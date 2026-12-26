/**
 * R160 — remote-workspaces-sidebar v0.13.2 mobile 1:1 visual/interaction polish
 * (approved_v3_unified). All tests here are intentionally written BEFORE the
 * production changes so the same file produces the red baseline and green proof.
 *
 * Coverage:
 *   1. pure tree-model contract: status view folds native attention into the
 *      orange needs_input (待查看) group, keeps individual attention visuals,
 *      and sums the merged member SessionSummary objects;
 *   2. repo-self-contained React DOM native shim (tests/r160-rnw-native.jsx,
 *      zero external RN runtime) rendered in headless Microsoft Edge at 390×844
 *      (light + dark): real CSS box model/geometry/clicks for surface2 fused bar, 36px visual/44px effective touch
 *      row, 14px typography, compact arrow slots with invisible hitSlop,
 *      compact … triggers beside content-sized right-aligned counts, status view
 *      unified orange 待查看 with non-empty counts on every visible group,
 *      scheduler drawer pause/resume monochrome vector icon with zero emoji.
 *
 * Screenshots are written OUTSIDE the repository to R160_SCREENSHOT_DIR (or
 * CA_EVIDENCE_DIR / tmp when unset) and are never committed.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createServer } from "node:http";
import { mkdir, writeFile, readFile } from "node:fs/promises";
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
const GB = 1024;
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
const summary = (total, active, running, leadKind, idle) => ({ total, active, running, leadKind, idle });

test("R160 unit: status view folds native attention into the single orange 待查看 group; no green 有新结果 group remains", () => {
  assert.deepEqual(STATUS_GROUP_ORDER, ["needs_input", "running", "failed", "waiting", "done"], "status view group order has no attention bucket");
  assert.equal(STATUS_GROUP_LABELS.needs_input, "待查看");
  const summaries = new Map([
    [wsRef("w-green").key, summary(2, 0, 0, null, 0)],
    [wsRef("w-orange").key, summary(1, 1, 0, "needs_input", 0)],
    [wsRef("w-run").key, summary(1, 1, 1, "running", 0)],
    [wsRef("w-done").key, summary(0, 0, 0, null, 0)],
  ]);
  const sections = assembleStatusSections({
    statusGroups: [
      { key: "running", title: "running", color: null, items: [wsRef("w-run")] },
      { key: "attention", title: "attention", color: null, items: [wsRef("w-green")] },
      { key: "needs_input", title: "needs_input", color: null, items: [wsRef("w-orange")] },
      { key: "done", title: "done", color: null, items: [wsRef("w-done")] },
    ],
    workspaceSessionSummaries: summaries,
  });
  assert.deepEqual(
    sections.map((section) => [section.indicator, section.groupKey, section.label, section.workspaceRefs.map((ref) => ref.id)]),
    [
      ["needs_input", "status:needs_input", "待查看", ["w-green", "w-orange"]],
      ["running", "status:running", "运行中", ["w-run"]],
      ["done", "status:done", "已完成", ["w-done"]],
    ],
    "native attention workspaces are merged into the original needs_input 待查看 group; no attention section is emitted",
  );
  assert.equal(sections.some((section) => section.indicator === "attention" || section.label === "有新结果"), false);
  const merged = sections[0];
  assert.equal(indicatorColor(merged.indicator, LIGHT), LIGHT.statusWarning, "group keeps the original orange warning semantics");
  assert.notEqual(indicatorColor(merged.indicator, LIGHT), LIGHT.statusSuccess, "never the green success colour");
  assert.deepEqual(merged.sessionSummary, summary(3, 1, 0, "needs_input", 0), "merged count = sum of member workspace SessionSummary objects");
  assert.equal(sections.find((section) => section.indicator === "done").sessionSummary.total, 0, "a visible status group may legitimately have zero sessions; UI must still show 0");
  // Individual session/row attention semantics stay untouched.
  assert.equal(indicatorVisual("attention", DARK).color, DARK.statusSuccess);
  assert.equal(STATUS_GROUP_LABELS.attention, "有新结果");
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
function resourceSpecs() {
  return {
    h1: { snapshot: snapshot("h1", { cpuCores: 8, cpuUsedCores: 3.1, cpuPercent: 38, totalMemMB: 63.7 * GB, usedMemMB: 37.4 * GB, availMemMB: 26.3 * GB, memPercent: 59, containerCapped: true }) },
    h2: { snapshot: snapshot("h2", { cpuCores: 12, cpuUsedCores: 4.0, cpuPercent: 34, totalMemMB: 31.5 * GB, usedMemMB: 24.0 * GB, availMemMB: 7.5 * GB, memPercent: 76 }) },
    h3: { snapshot: snapshot("h3", { cpuCores: 8, cpuUsedCores: 2.5, cpuPercent: 31, totalMemMB: 31.7 * GB, usedMemMB: 27.9 * GB, availMemMB: 3.8 * GB, memPercent: 88 }) },
    h4: { snapshot: snapshot("h4", { cpuCores: 4, cpuUsedCores: null, cpuPercent: null, cpuReady: false, totalMemMB: 15.6 * GB, usedMemMB: 7.9 * GB, availMemMB: 7.7 * GB, memPercent: 51, containerCapped: true }) },
  };
}
function schedulerHost(serverId, over = {}) {
  return {
    serverId, label: serverId, isLocal: false, isController: false, online: true, cpuReady: true,
    cpuPercent: 38, cpuAvg60s: 0.22, cpuCores: 8, cpuUsedCores: 3.1, memPercent: 59, memUsedGB: 37.4, memTotalGB: 63.7,
    availMemMB: 26_900, runningCount: 0, dshRunningCount: 0, stale: false, error: null,
    statusText: "可承接 · 空闲", statusTone: "ok",
    ...over,
  };
}
function fullView() {
  return {
    version: 1,
    role: "controller",
    generatedAt: "2026-12-26T12:00:00.000Z",
    doorbellPaused: false,
    summaryLine: "1 项任务正等主机空位 · 共 4 个会话在跑（其余受前置/同仓约束，见需求胶囊）",
    hosts: [
      schedulerHost("h1", { label: "公司-pc", isLocal: true, statusText: "可承接 · 空闲", statusTone: "ok" }),
      schedulerHost("h2", { label: "家-pc", memPercent: 76, statusText: "达内存安全线 · 2 在跑", statusTone: "busy" }),
      schedulerHost("h3", { label: "公司-笔记本", runningCount: 2, statusText: "可承接 · 2 在跑", statusTone: "ok" }),
      schedulerHost("h4", { label: "公司-pc-cage", isController: true, runningCount: null, dshRunningCount: null, statusText: "主控机 · 容器限额", statusTone: "controller" }),
    ],
    doorbells: [
      { waitKey: "wk-1", controllerAgentId: "agent-1", controllerTitle: "R138 调度", label: "等待空位：R138 家-pc 零 DSH 升级", filterSummary: "仅家-pc · 需 0 个 DSH 在跑", armedAt: NOW - 1000 },
    ],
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

async function mountFixture(page, { theme = lightTheme, prefs = defaultPrefs(), resources = resourceSpecs(), view = null } = {}) {
  const data = buildWorkspaceFixture();
  await page.evaluate(({ data: fixture, prefs: values, theme: t, resources: specs, view: initial }) => {
    const controls = window.__r160.controls;
    controls.seed({ ...fixture, settingsValues: values });
    window.__r160.setTheme(t);
    if (initial) {
      const fresh = () => JSON.parse(JSON.stringify(initial));
      const state = { view: fresh() };
      const pool = new Map();
      for (const [serverId, spec] of Object.entries(specs)) {
        const entry = { serverId, invoke: () => Promise.resolve(spec.snapshot) };
        if (serverId === "h1") {
          entry.invokeView = () => Promise.resolve(state.view);
          entry.invokeControl = (input) => {
            if (input.action === "set_paused") {
              state.view = { ...state.view, doorbellPaused: input.paused, summaryLine: input.paused ? "自动唤醒已暂停 · 共 4 个会话在跑 · 1 项等待空位" : fresh().summaryLine };
            }
            return Promise.resolve(state.view);
          };
        }
        pool.set(Symbol(serverId), entry);
      }
      globalThis[Symbol.for("paseo.plugin.cross-host-orchestrator.host-resources-pool.v1")] = pool;
    } else {
      const pool = new Map();
      for (const [serverId, spec] of Object.entries(specs)) pool.set(Symbol(serverId), { serverId, invoke: () => Promise.resolve(spec.snapshot) });
      globalThis[Symbol.for("paseo.plugin.cross-host-orchestrator.host-resources-pool.v1")] = pool;
    }
    window.__r160.mount({ theme: t, compact: true });
  }, { data, prefs, theme, resources, view });
  await page.locator('[data-testid="host-resource-bar"]').waitFor({ state: "visible" });
  await page.waitForFunction(() => document.querySelector('[data-testid="host-resource-value-cpu-h1"]')?.textContent.includes("38"));
}

async function shot(page, name) {
  const file = join(screenshotDir, name);
  await page.screenshot({ path: file });
  return file;
}

// --------------------------- R160 RNW: host view ---------------------------
test("R160 DOM shim Edge 390×844 host view: surface2 36px bar with 14px typography, compact 18px arrow slots + ≥44px hit areas, 22px … beside compact content-sized counts, real session alignment; screenshot saved", { timeout: 180000 }, async () => {
  const { page, errors } = await openPage();
  await mountFixture(page);
  await page.locator('[aria-label^="主机 公司-pc，"]').waitFor({ state: "visible" });

  // ---- top resource bar: light surface2 #f4f4f5, frameless, ~36px, 14px type
  const bar = await page.evaluate(() => {
    const q = (id) => document.querySelector(`[data-testid="${id}"]`);
    const rect = (node) => { const r = node.getBoundingClientRect(); return { x: r.x, y: r.y, left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
    const bar = q("host-resource-bar");
    const summary = q("host-resource-summary");
    const row = q("host-resource-summary-row");
    const bs = getComputedStyle(bar);
    const ss = getComputedStyle(summary);
    const chips = ["h1", "h2", "h3", "h4"].map((sid) => {
      const name = q(`host-resource-chip-name-${sid}`);
      const cpu = q(`host-resource-value-cpu-${sid}`);
      const mem = q(`host-resource-value-mem-${sid}`);
      const ns = getComputedStyle(name); const cs = getComputedStyle(cpu); const ms = getComputedStyle(mem);
      return {
        sid, nameText: name.textContent,
        name: { fontSize: ns.fontSize, fontWeight: ns.fontWeight, color: ns.color },
        cpu: { text: cpu.textContent, fontSize: cs.fontSize, fontWeight: cs.fontWeight, color: cs.color, fontVariantNumeric: cs.fontVariantNumeric },
        mem: { text: mem.textContent, fontSize: ms.fontSize, fontWeight: ms.fontWeight, color: ms.color, fontVariantNumeric: ms.fontVariantNumeric },
      };
    });
    return {
      bar: rect(bar), summary: rect(summary), row: rect(row),
      style: { backgroundColor: bs.backgroundColor, borderTopWidth: bs.borderTopWidth, borderLeftWidth: bs.borderLeftWidth, borderRightWidth: bs.borderRightWidth, borderBottomWidth: bs.borderBottomWidth, borderBottomColor: bs.borderBottomColor, borderRadius: bs.borderTopLeftRadius, boxShadow: bs.boxShadow },
      summaryStyle: { minHeight: ss.minHeight, paddingLeft: ss.paddingLeft, paddingRight: ss.paddingRight },
      rowStyle: { gap: getComputedStyle(row).gap, columnGap: getComputedStyle(row).columnGap },
      hitSlop: window.__r160PressableProps["host-resource-summary"]?.hitSlop ?? null,
      ariaExpanded: summary.getAttribute("aria-expanded"),
      text: bar.innerText,
      chips,
      overflow: { doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, root: document.getElementById("root").scrollWidth, bar: bar.scrollWidth, barClient: bar.clientWidth, row: row.scrollWidth, rowClient: row.clientWidth },
    };
  });
  assert.equal(bar.style.backgroundColor, rgb("#f4f4f5"), "collapsed resource bar uses real surface2 light #f4f4f5");
  assert.equal(bar.style.backgroundColor, rgb(LIGHT.surface2));
  assert.notEqual(bar.style.backgroundColor, rgb(LIGHT.surface1), "no longer surface1");
  for (const side of ["borderTopWidth", "borderLeftWidth", "borderRightWidth"]) assert.equal(bar.style[side], "0px", `no ${side}`);
  assert.equal(bar.style.borderBottomWidth, "1px", "only the 1px bottom hairline");
  assert.equal(bar.style.borderBottomColor, rgb(LIGHT.border));
  assert.equal(bar.style.borderRadius, "0px");
  assert.ok(Math.abs(bar.bar.width - 390) <= 1, `bar spans the 390px phone width: ${bar.bar.width}`);
  assert.ok(Math.abs(bar.bar.top) <= 0.5, `bar sits at the very top: ${bar.bar.top}`);
  assert.ok(bar.summary.height >= 35 && bar.summary.height <= 37.5, `collapsed visual height ~36px, got ${bar.summary.height}`);
  assert.ok(bar.bar.height >= 36 && bar.bar.height <= 39, `bar visual height stays ~36-38px incl. hairline, got ${bar.bar.height}`);
  const summarySlop = bar.hitSlop ?? {};
  assert.ok(bar.summary.height + (summarySlop.top ?? 0) + (summarySlop.bottom ?? 0) >= 44, `invisible hitSlop keeps ≥44px effective touch height: ${JSON.stringify(summarySlop)} + ${bar.summary.height}`);
  assert.equal(bar.ariaExpanded, null, "R160 r2: no intermediate expanded toggle state");
  assert.equal(bar.summaryStyle.paddingLeft, "16px");
  assert.equal(bar.summaryStyle.paddingRight, "16px");
  assert.equal(bar.text.includes("●"), false, "no status dots");
  assert.equal(bar.text.includes("--"), false, "unready CPU now uses the em dash — in the graphical value column");
  for (const chip of bar.chips) {
    assert.equal(chip.name.fontSize, "14px", `${chip.sid} short alias stays 14px`);
    assert.ok(chip.name.fontWeight === "400" || chip.name.fontWeight === "normal");
    for (const value of [chip.cpu, chip.mem]) {
      assert.equal(value.fontSize, "11px", `${chip.sid} R160 r2 stacked value font size`);
      assert.equal(value.fontWeight, "500");
      assert.ok(value.fontVariantNumeric.includes("tabular-nums"), `${chip.sid} tabular numerals`);
    }
    const expectedCpu = chip.sid === "h4" ? rgb(LIGHT.foregroundMuted) : rgb(LIGHT.foreground);
    const expectedMem = chip.sid === "h2" ? rgb(LIGHT.statusWarning) : chip.sid === "h3" ? rgb(LIGHT.statusDanger) : rgb(LIGHT.foregroundMuted);
    assert.equal(chip.cpu.color, expectedCpu, `${chip.sid} CPU top value colour`);
    assert.equal(chip.mem.color, expectedMem, `${chip.sid} memory bottom value colour`);
    if (chip.sid === "h4") assert.equal(chip.cpu.text, "—", "unready CPU shows em dash");
  }
  for (const expected of ["公", "家", "本", "笼"]) assert.ok(bar.text.includes(expected), `graphical bar still shows alias ${expected}`);
  assert.ok(bar.overflow.doc <= 390 && bar.overflow.body <= 390 && bar.overflow.root <= 390, `no horizontal overflow collapsed: ${JSON.stringify(bar.overflow)}`);
  assert.ok(bar.overflow.row <= bar.overflow.rowClient + 1, `summary never wraps or clips: ${bar.overflow.row}/${bar.overflow.rowClient}`);
  const baselineTops = await page.locator('[data-testid^="host-resource-chip-name-"]').evaluateAll((nodes) => nodes.map((n) => Math.round(n.getBoundingClientRect().top)));
  assert.equal(new Set(baselineTops).size <= 1, true, `all four host aliases share one row: ${JSON.stringify(baselineTops)}`);
  assert.deepEqual(errors, [], "zero console/page errors");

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
  assert.equal(geometry.count.text, "2/3");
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

  // ---- dark theme: same surface2 token contract (#272A29) and 14px type
  const dark = await openPage();
  await mountFixture(dark.page, { theme: darkTheme });
  const darkBar = await dark.page.evaluate(() => {
    const q = (id) => document.querySelector(`[data-testid="${id}"]`);
    const bar = q("host-resource-bar"); const summary = q("host-resource-summary");
    const bs = getComputedStyle(bar);
    const value = getComputedStyle(q("host-resource-value-cpu-h1"));
    const name = getComputedStyle(q("host-resource-chip-name-h1"));
    return { bg: bs.backgroundColor, borderTop: bs.borderTopWidth, borderBottom: bs.borderBottomWidth, summaryHeight: summary.getBoundingClientRect().height, valueSize: value.fontSize, nameSize: name.fontSize, valueWeight: value.fontWeight };
  });
  assert.equal(darkBar.bg, rgb("#272A29"), `dark collapsed bar uses real surface2 #272A29, got ${darkBar.bg}`);
  assert.equal(darkBar.borderTop, "0px");
  assert.equal(darkBar.borderBottom, "1px");
  assert.ok(darkBar.summaryHeight >= 35 && darkBar.summaryHeight <= 37.5);
  assert.equal(darkBar.valueSize, "11px");
  assert.equal(darkBar.nameSize, "14px");
  assert.equal(darkBar.valueWeight, "500");
  await dark.page.locator('[data-testid="host-resource-summary"]').click();
  await dark.page.locator('[data-testid="host-resource-drawer"]').waitFor({ state: "visible" });
  const darkOpen = await dark.page.evaluate(() => {
    const q = (id) => document.querySelector(`[data-testid="${id}"]`);
    return { bg: getComputedStyle(q("host-resource-bar")).backgroundColor, details: document.querySelectorAll('[data-testid="host-resource-details"]').length, title: q("host-resource-drawer")?.innerText ?? "" };
  });
  assert.equal(darkOpen.bg, rgb("#272A29"), "dark surface2 block stays behind the drawer");
  assert.equal(darkOpen.details, 0, "R160 r2: direct open, no intermediate expanded list");
  assert.ok(darkOpen.title.includes("主机资源详情"));
  assert.deepEqual(dark.errors, [], "zero dark theme errors");
  await dark.page.close();
});

// --------------------------- R160 RNW: status view -------------------------
test("R160 DOM shim Edge 390×844 status view: no green 有新结果 group; native attention merges into orange 待查看; every visible group (pinned/running/待查看/…/已完成 zero-session) shows a right-aligned numeric count; screenshot saved", { timeout: 180000 }, async () => {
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
        rowRect: rect(node),
        role: node.getAttribute("role"),
      };
    };
    const wsRows = buttons.filter((n) => (n.getAttribute("aria-label") ?? "").startsWith("打开工作区 ")).map((node) => ({ label: node.getAttribute("aria-label"), text: node.innerText, glyphIcon: node.querySelector("[data-icon]")?.getAttribute("data-icon") ?? null, glyphColor: node.querySelector("[data-icon]") ? getComputedStyle(node.querySelector("[data-icon]")).color : null }));
    const overflow = { doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, root: document.getElementById("root").scrollWidth };
    return { status: headers.map(read), pinned: pinned ? read(pinned) : null, wsRows, overflow, barBg: getComputedStyle(document.querySelector('[data-testid="host-resource-bar"]')).backgroundColor };
  });
  assert.equal(status.barBg, rgb("#f4f4f5"), "status view shares the same surface2 fused top bar");
  const labels = status.status.map((h) => h.aria);
  assert.equal(labels.some((label) => label.includes("有新结果") || label.includes("切换状态 有新结果")), false, `no green 有新结果 status group header: ${JSON.stringify(labels)}`);
  assert.equal(status.status.some((h) => h.badge?.checkColor), false, "no green Check status group glyph rendered");
  const byLabel = (prefix) => status.status.find((h) => h.aria.startsWith(`切换状态 ${prefix}`));
  const pending = byLabel("待查看");
  assert.ok(pending, `orange 待查看 group exists: ${JSON.stringify(labels)}`);
  assert.equal(pending.alertColor, rgb(LIGHT.statusWarning), `待查看 group title glyph is the original orange statusWarning, got ${pending.alertColor}`);
  assert.equal(pending.badge?.text, "1/3", `待查看 count combines native needs_input 1/2 + native attention 0/1 → 1/3 amber numerator, got ${JSON.stringify(pending.badge)}`);
  assert.equal(pending.badge?.color, rgb(LIGHT.statusWarning), "active numerator uses orange warning colour");
  assert.ok(status.status.filter((h) => h.aria.startsWith("切换状态 待查看")).length === 1, "exactly one unified 待查看 group");
  assert.deepEqual(status.status.map((h) => h.aria.replace(/，.*$/, "")), ["切换状态 待查看", "切换状态 运行中", "切换状态 失败", "切换状态 等待中", "切换状态 已完成"], "status order follows the unified canonical order with no attention bucket");
  // Every visible status/pinned group exposes a non-empty numeric count on its right.
  for (const header of status.status) {
    assert.ok(header.role === "button");
    assert.ok(header.badge, `visible group ${header.aria} renders a count badge`);
    assert.match(header.badge.text, /^\d+(\/\d+)?$/, `visible group ${header.aria} shows numeric count, got ${JSON.stringify(header.badge.text)}`);
    assert.ok(header.badge.rect.width > 0 && header.badge.rect.right <= header.rowRect.right, `count sits inside the right edge of ${header.aria}`);
  }
  assert.equal(byLabel("运行中").badge.text, "2/3");
  assert.equal(byLabel("运行中").badge.color, rgb("#2563EB"), "running numerator keeps the official blue");
  assert.equal(byLabel("失败").badge.text, "1/2");
  assert.equal(byLabel("等待中").badge.text, "1/1");
  assert.equal(byLabel("已完成").badge.text, "0", "visible zero-session status group still renders an accurate 0 instead of blank");
  assert.equal(byLabel("已完成").badge.color, rgb(LIGHT.foregroundMuted), "zero count is muted grey");
  assert.ok(status.pinned, "visible pinned group exists");
  assert.equal(status.pinned.badge?.text, "1/1", "pinned header shows its right-side count (running lead 1 active of 1 total → 1/1)");
  assert.equal(status.pinned.badge?.color, rgb("#2563EB"), "pinned running numerator keeps official blue");
  assert.ok(status.pinned.badge?.rect.right <= status.pinned.rowRect.right);
  // Native attention workspace joined 待查看 and renders with the unified orange semantics inside this view.
  const attentionWs = status.wsRows.find((row) => row.label.startsWith("打开工作区 家庭相册整理"));
  assert.ok(attentionWs, "native attention workspace is listed in the unified group");
  assert.ok(attentionWs.label.includes("，待查看，"), `status-view row wording is unified to 待查看: ${attentionWs.label}`);
  assert.equal(attentionWs.label.includes("有新结果"), false, "no green 有新结果 wording on the status-view row");
  assert.equal(attentionWs.glyphIcon, "AlertCircle", "status-view row uses the orange warning glyph, not the green attention check");
  assert.equal(attentionWs.glyphColor, rgb(LIGHT.statusWarning), `status-view row glyph is orange statusWarning, got ${attentionWs.glyphColor}`);
  assert.ok(status.overflow.doc <= 390 && status.overflow.body <= 390 && status.overflow.root <= 390, `no horizontal overflow status view: ${JSON.stringify(status.overflow)}`);
  assert.deepEqual(errors, [], "zero console/page errors status view");
  const statusShot = await shot(page, "r160-390-status-view.png");
  assert.ok(statusShot.endsWith("r160-390-status-view.png"));
  await page.close();
});

// ------------------------ R160 RNW: scheduler drawer -----------------------
test("R160 DOM shim Edge 390×844 scheduler drawer: pause/resume uses a monochrome 14px vector icon (Pause/Play) inheriting text colour, zero ⏸/▶ emoji or variation selector; real control click toggles to Play; screenshot saved", { timeout: 180000 }, async () => {
  const { page, errors } = await openPage();
  await mountFixture(page, { view: fullView() });
  // R160 r2: tapping the top summary opens the drawer directly (no intermediate list).
  await page.locator('[data-testid="host-resource-summary"]').click();
  const drawer = page.locator('[data-testid="host-resource-drawer"]');
  await drawer.waitFor({ state: "visible" });
  assert.equal(await page.locator('[data-testid="host-resource-details"]').count(), 0, "no intermediate expanded list was mounted");
  await page.waitForFunction(() => document.querySelector('[data-testid="host-resource-scheduler-summary"]')?.innerText.includes("1 项任务"));
  const inspectPause = () => page.evaluate(() => {
    const q = (id) => document.querySelector(`[data-testid="${id}"]`);
    const pause = q("host-resource-pause-toggle");
    const drawerNode = q("host-resource-drawer");
    const svg = pause.querySelector("svg");
    const iconWrap = pause.querySelector("[data-icon]");
    const textNodes = [...pause.querySelectorAll("*")].filter((n) => n.children.length === 0 && n.textContent.length > 0).map((n) => n.textContent);
    const cs = getComputedStyle(pause);
    return {
      exists: Boolean(pause),
      aria: pause.getAttribute("aria-label"),
      innerText: pause.innerText,
      textContent: pause.textContent,
      ownText: textNodes.join(""),
      hasSvg: Boolean(svg),
      svgWidth: svg?.getAttribute("width") ?? null,
      svgHeight: svg?.getAttribute("height") ?? null,
      svgStroke: svg?.getAttribute("stroke") ?? null,
      svgFill: svg?.getAttribute("fill") ?? null,
      svgPathCount: svg ? svg.querySelectorAll("path,rect,circle,line,polygon,line").length : 0,
      iconName: iconWrap?.getAttribute("data-icon") ?? null,
      iconColor: iconWrap ? getComputedStyle(iconWrap).color : null,
      foreground: getComputedStyle(document.querySelector('[data-testid="host-resource-drawer-title"]')).color,
      rect: pause.getBoundingClientRect().toJSON(),
      background: cs.backgroundColor,
      radius: cs.borderTopLeftRadius,
      height: cs.height,
      drawerText: drawerNode.innerText,
      emojiRegex: /[\u23F8\u23F9\u23FA\u25B6\u25B8\uFE0F\u{1F3A6}\u{1F4E9}\u{1F50A}]/u.test(pause.textContent),
      drawerEmojiRegex: /[\u23F8\u23F9\u23FA\u25B6\uFE0F]/u.test(drawerNode.innerText),
      bodyText: document.body.innerText,
    };
  });
  const before = await inspectPause();
  assert.equal(before.exists, true, "pause pill exists with authoritative controller view");
  assert.equal(before.aria, "暂停唤醒");
  assert.equal(norm(before.ownText), "暂停唤醒", `visible label is plain 暂停唤醒 with no emoji prefix, got ${JSON.stringify(before.ownText)}`);
  assert.equal(before.emojiRegex, false, "no ⏸/▶/variation-selector emoji in pause control");
  assert.equal(before.drawerEmojiRegex, false, "no system colour pause/play emoji anywhere in the drawer");
  assert.equal(before.textContent.includes("⏸"), false);
  assert.equal(before.textContent.includes("▶"), false);
  assert.equal(before.hasSvg, true, "monochrome vector SVG icon rendered inside pause pill");
  assert.equal(before.iconName, "Pause", "SDK Lucide Pause icon name");
  assert.equal(before.svgWidth, "14");
  assert.equal(before.svgHeight, "14");
  assert.equal(before.svgStroke, "currentColor", "stroke inherits current text colour");
  assert.equal(before.svgPathCount, 2, "Pause icon draws two vector bars");
  assert.equal(before.iconColor, rgb(LIGHT.foreground), "icon inherits colors.text/foreground");
  assert.equal(before.iconColor, before.foreground, "same monochrome colour as drawer title");
  assert.ok(before.drawerText.includes("主机资源与调度"));
  assert.ok(before.drawerText.includes("1 项任务正等主机空位"), "server summary verbatim");
  assert.ok(Math.abs(Number.parseFloat(before.height) - 28) <= 0.75, `pause pill stays compact 28px: ${before.height}`);
  assert.equal(before.radius, "999px");
  assert.deepEqual(errors, [], "zero console/page errors drawer");
  const drawerShot = await shot(page, "r160-390-scheduler-drawer.png");
  assert.ok(drawerShot.endsWith("r160-390-scheduler-drawer.png"));

  // Real click: server-side paused view returns → label + Play icon update, still no emoji.
  await page.locator('[data-testid="host-resource-pause-toggle"]').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="host-resource-pause-toggle"]')?.getAttribute("aria-label") === "恢复唤醒");
  const afterClick = await inspectPause();
  assert.equal(afterClick.aria, "恢复唤醒");
  assert.equal(norm(afterClick.ownText), "恢复唤醒");
  assert.equal(afterClick.emojiRegex, false);
  assert.equal(afterClick.drawerEmojiRegex, false);
  assert.equal(afterClick.hasSvg, true);
  assert.equal(afterClick.iconName, "Play", "resume state renders Lucide Play vector");
  assert.equal(afterClick.svgWidth, "14");
  assert.equal(afterClick.svgHeight, "14");
  assert.equal(afterClick.svgStroke, "currentColor");
  assert.equal(afterClick.svgPathCount >= 1, true);
  assert.equal(afterClick.iconColor, rgb(LIGHT.foreground));
  assert.equal(afterClick.textContent.includes("▶"), false);
  // Dark drawer: icon inherits dark foreground text token.
  await page.close();
  const dark = await openPage();
  await mountFixture(dark.page, { theme: darkTheme, view: fullView() });
  await dark.page.locator('[data-testid="host-resource-summary"]').click();
  await dark.page.locator('[data-testid="host-resource-drawer"]').waitFor({ state: "visible" });
  const darkPause = await dark.page.evaluate(() => {
    const pause = document.querySelector('[data-testid="host-resource-pause-toggle"]');
    return { iconColor: getComputedStyle(pause.querySelector("[data-icon]")).color, text: pause.textContent };
  });
  assert.equal(darkPause.iconColor, rgb("#f4f4f5"), "dark drawer vector icon inherits colors.foreground text token");
  assert.equal(darkPause.text.includes("⏸") || darkPause.text.includes("▶"), false);
  await dark.page.close();
});
