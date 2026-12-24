import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_SESSION_TITLE_CHARS, isValidSessionAgentId, normalizeSessionRenameTitle, sessionRenameDraftState } from "../shared/session-rename.ts";
import { buildOfficialAgentUpdateArgs, classifyRenameFailure, renameSessionOnHost, resolvePaseoCliPath, SESSION_RENAME_TIMEOUT_MS } from "../server/session-rename.ts";
import { executeSessionRename, getRenameRpcPoolEntries, registerRenameRpcExecutor } from "../client/rename-rpc-pool.ts";

const ID = "123e4567-e89b-42d3-a456-426614174000";
const HOSTS = [{ serverId: "h1", label: "公司-pc", status: "online" }, { serverId: "h2", label: "家-pc", status: "online" }];
const HAS_RENAME = /agent\.update\.call|unknown plugin rpc/i;

test("R67 session-rename: title trim, 1..200 host limit, blank/overlong/NUL rejected; same trimmed title needs no submit", () => {
  assert.deepEqual(normalizeSessionRenameTitle("  \t修复发布计划\n "), { ok: true, title: "修复发布计划" });
  assert.equal(normalizeSessionRenameTitle("   \n ").code, "invalid_title");
  assert.equal(normalizeSessionRenameTitle("x".repeat(MAX_SESSION_TITLE_CHARS)).ok, true);
  assert.equal(normalizeSessionRenameTitle("x".repeat(MAX_SESSION_TITLE_CHARS + 1)).code, "title_too_long");
  assert.equal(normalizeSessionRenameTitle("a\u0000b").code, "invalid_characters");
  assert.equal(normalizeSessionRenameTitle("a\nb").code, "invalid_characters");
  assert.equal(normalizeSessionRenameTitle("a\r\nb").code, "invalid_characters");
  assert.equal(isValidSessionAgentId(ID), true);
  for (const bad of ["-x", "abc", "123e4567-e89b-42d3-a456-42661417400Z", "--help", "123e4567-e89b-42d3-a456-426614174000 --name=x"]) assert.equal(isValidSessionAgentId(bad), false);
  assert.equal(sessionRenameDraftState("  原名  ", "原名").changed, false);
  assert.equal(sessionRenameDraftState("  新名  ", "原名").changed, true);
  assert.equal(sessionRenameDraftState("    ", "原名").valid, false);
});

test("R67 session-rename: argv arrays only; Windows metacharacters and leading-dash titles stay one value", async () => {
  for (const raw of ["A & calc.exe", "A | whoami", "100% %PATH% %COMSPEC%", "caret ^ & | < >", "-LeadingDash", "--name=evil", "`$(touch nope)`"]) {
    const calls = [];
    const result = await renameSessionOnHost({ agentId: ID, title: `  ${raw}  `, env: { PASEO_CLI: "C:\\Paseo\\bin\\paseo.cmd" }, exists: () => true, exec: async (...args) => { calls.push(args); return { stdout: "", stderr: "" }; } });
    assert.deepEqual(result, { ok: true, code: "renamed", message: "会话名称已更新。" });
    assert.equal(calls.length, 1);
    const [command, argv, options] = calls[0];
    assert.equal(command, "C:\\Paseo\\bin\\paseo.cmd");
    assert.deepEqual(argv, ["agent", "update", "--json", `--name=${raw.trim()}`, "--", ID]);
    assert.ok(argv.every((value) => typeof value === "string"));
    assert.equal(options.shell, false, "never shell-concatenate any title/ID");
    assert.equal(options.timeout, SESSION_RENAME_TIMEOUT_MS);
    assert.ok(options.maxBuffer > 0);
  }
  assert.deepEqual(buildOfficialAgentUpdateArgs(ID, "--x\n&y"), ["agent", "update", "--json", "--name=--x\n&y", "--", ID]);
});

test("R67 session-rename: ASCII double quote is explicitly rejected before spawn on actual Windows .cmd channel, never silently dropped; POSIX direct paseo and Windows direct exe keep it verbatim", async () => {
  const quoted = '  发布 "旗舰" 版本  ';
  const winCmdCalls = [];
  const winCmd = await renameSessionOnHost({
    agentId: ID, title: quoted, env: { PASEO_CLI: "C:\\Users\\me\\.local\\bin\\paseo.cmd" }, platform: "win32", exists: () => true,
    exec: async (...args) => { winCmdCalls.push(args); return { stdout: "", stderr: "" }; },
  });
  assert.equal(winCmdCalls.length, 0, "rejected before any process is spawned; no silent quote stripping");
  assert.deepEqual(winCmd, { ok: false, code: "windows_cmd_quote", message: "Windows 端官方命令行暂不支持英文双引号，请改用中文引号或去掉后重试。" });
  assert.doesNotMatch(winCmd.message, /app\.asar|unpacked|C:\\|cmd\.exe/);
  for (const raw of ["C:\\Paseo\\bin\\paseo.cmd", "C:\\Paseo\\bin\\PASEO.CMD", "C:\\tools\\paseo.bat"]) {
    assert.equal((await renameSessionOnHost({ agentId: ID, title: quoted, env: { PASEO_CLI: raw }, platform: "win32", exists: () => true, exec: async () => { throw new Error("must not spawn"); } })).code, "windows_cmd_quote");
  }
  // Normal Windows titles and Chinese curly quotes remain valid on .cmd.
  const chineseQuote = await renameSessionOnHost({ agentId: ID, title: '发布 “旗舰” 版本', env: { PASEO_CLI: "C:\\Paseo\\bin\\paseo.cmd" }, platform: "win32", exists: () => true, exec: async () => ({ stdout: "{}", stderr: "" }) });
  assert.equal(chineseQuote.ok, true);
  // POSIX host (e.g. cage) uses direct executable `paseo`; ASCII quotes pass unchanged as one argv value.
  const posixCalls = [];
  const linux = await renameSessionOnHost({ agentId: ID, title: quoted, env: { PASEO_CLI: "/home/cage/.local/bin/paseo" }, platform: "linux", execPath: "/usr/bin/node", exists: () => true, exec: async (...args) => { posixCalls.push(args); return { stdout: "", stderr: "" }; } });
  assert.deepEqual(linux, { ok: true, code: "renamed", message: "会话名称已更新。" });
  assert.equal(posixCalls.length, 1);
  assert.deepEqual(posixCalls[0].slice(0, 2), ["/home/cage/.local/bin/paseo", ["agent", "update", "--json", '--name=发布 "旗舰" 版本', "--", ID]]);
  const macos = await renameSessionOnHost({ agentId: ID, title: quoted, env: { PASEO_CLI: "/opt/homebrew/bin/paseo" }, platform: "darwin", exists: () => true, exec: async () => ({ stdout: "", stderr: "" }) });
  assert.equal(macos.ok, true);
  // A real direct .exe is not the batch shim channel; let the public runner pass argv to it.
  const directArgs = [];
  const direct = await renameSessionOnHost({ agentId: ID, title: quoted, env: { PASEO_CLI: "C:\\Paseo\\bin\\paseo.exe" }, platform: "win32", exists: () => true, exec: async (...args) => { directArgs.push(args); return { stdout: "", stderr: "" }; } });
  assert.equal(direct.ok, true);
  assert.equal(directArgs[0][1][3], '--name=发布 "旗舰" 版本');
  // Shared validator itself stays platform-neutral so the client never falsely rejects a cage rename.
  assert.deepEqual(normalizeSessionRenameTitle(quoted), { ok: true, title: '发布 "旗舰" 版本' });
});

test("R67 session-rename: locator prefers bundled PASEO_CLI/resources, falls back PATH with .cmd handling, never invents a command", () => {
  const existsSet = new Set(["D:\\Apps\\Paseo\\resources\\bin\\paseo.cmd", "C:\\tools\\paseo.cmd"]);
  const exists = (p) => existsSet.has(p);
  assert.equal(resolvePaseoCliPath({ env: { PASEO_CLI: "D:\\Apps\\Paseo\\resources\\bin\\paseo.cmd" }, platform: "win32", execPath: "C:\\node.exe", exists }), "D:\\Apps\\Paseo\\resources\\bin\\paseo.cmd");
  assert.equal(resolvePaseoCliPath({ env: { PASEO_CLI: "D:\\stale\\missing.cmd" }, platform: "win32", execPath: "D:\\Apps\\Paseo\\Paseo.exe", resourcesPath: "D:\\Apps\\Paseo\\resources", exists }), "D:\\Apps\\Paseo\\resources\\bin\\paseo.cmd");
  assert.equal(resolvePaseoCliPath({ env: { PATH: "C:\\Windows;C:\\tools" }, platform: "win32", execPath: "C:\\node.exe", exists }), "C:\\tools\\paseo.cmd");
  assert.equal(resolvePaseoCliPath({ env: { PATH: "C:\\Windows" }, platform: "win32", execPath: "C:\\node.exe", exists }), null);
  assert.equal(resolvePaseoCliPath({ env: { PATH: "/usr/bin:/opt/paseo/bin" }, platform: "linux", execPath: "/usr/bin/node", exists: (p) => p === "/opt/paseo/bin/paseo" }), "/opt/paseo/bin/paseo");
  assert.equal(resolvePaseoCliPath({ env: {}, platform: "linux", execPath: "/usr/bin/node", exists: () => false }), null);
});

test("R67 session-rename: missing CLI and hostile/invalid input never spawn; timeout/not-found/archived/CLI failures are explicit and sanitized", async () => {
  let spawned = 0;
  const exec = async () => { spawned += 1; return { stdout: "", stderr: "" }; };
  const env = { PASEO_CLI: "C:\\Paseo\\paseo.cmd" };
  const missing = await renameSessionOnHost({ agentId: ID, title: "新名", env: { PATH: "C:\\empty" }, platform: "win32", execPath: "C:\\node.exe", exists: () => false, exec });
  assert.equal(missing.ok, false); assert.equal(missing.code, "cli_missing"); assert.match(missing.message, /无法找到.*官方命令行/);
  assert.equal((await renameSessionOnHost({ agentId: "--name=x", title: "新名", env: {}, exists: () => true, exec })).code, "invalid_agent");
  assert.equal((await renameSessionOnHost({ agentId: ID, title: "   ", env: {}, exists: () => true, exec })).code, "invalid_title");
  assert.equal((await renameSessionOnHost({ agentId: ID, title: "x".repeat(201), env: {}, exists: () => true, exec })).code, "title_too_long");
  assert.equal((await renameSessionOnHost({ agentId: ID, title: "line1\nline2", env, exists: () => true, exec })).code, "invalid_characters");
  assert.equal(spawned, 0);
  const timeout = await renameSessionOnHost({ agentId: ID, title: "新名", env, exists: () => true, exec: async () => { throw Object.assign(new Error("secret-path"), { killed: true, signal: "SIGTERM" }); } });
  assert.equal(timeout.code, "timeout"); assert.equal(timeout.outcomeUnknown, true); assert.match(timeout.message, /结果未知.*未自动重发/); assert.doesNotMatch(timeout.message, /secret-path/);
  const archived = await renameSessionOnHost({ agentId: ID, title: "新名", env, exists: () => true, exec: async () => { throw Object.assign(new Error("x"), { stderr: "Error: Agent is archived at C:\\private\\x" }); } });
  assert.equal(archived.code, "archived"); assert.match(archived.message, /已归档/); assert.doesNotMatch(archived.message, /private/);
  assert.equal(classifyRenameFailure({ stderr: "Agent not found: abc" }).code, "not_found");
  const raw = classifyRenameFailure({ code: 1, stderr: "password=topsecret exploded" });
  assert.equal(raw.code, "failed"); assert.doesNotMatch(raw.message, /topsecret|exploded/);
  const cliGone = await renameSessionOnHost({ agentId: ID, title: "新名", env, exists: () => true, exec: async () => { throw Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }); } });
  assert.equal(cliGone.code, "cli_missing");
});

test("R67 session-rename: target-host-only routing uses exact executor, no relay/failover/retry; offline/old-plugin clear messages; transport uncertainty never resends", async () => {
  const root = {}; let h1Calls = 0; let h2Calls = 0;
  const reg1 = registerRenameRpcExecutor(async (input) => { h1Calls += 1; return { ok: true, code: "renamed", message: `h1:${input.title}` }; }, root);
  const reg2 = registerRenameRpcExecutor(async (input) => { h2Calls += 1; return { ok: true, code: "renamed", message: `h2:${input.title}` }; }, root);
  reg1.setServerId("h1"); reg2.setServerId("h2");
  const fallback = async () => { throw new Error("fallback must not be called when target pool exists"); };
  const input = { agentId: ID, title: "同名但不同主机" };
  assert.equal((await executeSessionRename({ targetServerId: "h1", hosts: HOSTS, poolEntries: getRenameRpcPoolEntries(root), fallbackInvoke: fallback, input })).message, "h1:同名但不同主机");
  assert.equal((await executeSessionRename({ targetServerId: "h2", hosts: HOSTS, poolEntries: getRenameRpcPoolEntries(root), fallbackInvoke: fallback, input })).message, "h2:同名但不同主机");
  assert.deepEqual([h1Calls, h2Calls], [1, 1], "same numeric/id-shaped session on two hosts never crosses");
  const off = await executeSessionRename({ targetServerId: "off", hosts: [...HOSTS, { serverId: "off", label: "离线机", status: "offline" }], poolEntries: getRenameRpcPoolEntries(root), fallbackInvoke: fallback, input });
  assert.equal(off.code, "offline"); assert.match(off.message, /离线/);
  const oldHosts = [{ serverId: "old", label: "旧版机", status: "online" }];
  const old = await executeSessionRename({ targetServerId: "old", hosts: oldHosts, poolEntries: getRenameRpcPoolEntries(root), fallbackInvoke: fallback, input });
  assert.equal(old.code, "unsupported"); assert.match(old.message, /插件版本过旧|尚未就绪/);
  let attempts = 0; const uncertain = await executeSessionRename({ targetServerId: "h2", hosts: HOSTS, poolEntries: [{ id: Symbol("x"), serverId: "h2", invoke: async () => { attempts += 1; throw new Error("Transport not connected"); } }], fallbackInvoke: fallback, input });
  assert.equal(attempts, 1, "single attempt only; never automatically resend"); assert.equal(uncertain.outcomeUnknown, true); assert.match(uncertain.message, /结果未知.*未自动重发/);
  const unknownRpc = await executeSessionRename({ targetServerId: "h2", hosts: HOSTS, poolEntries: [{ id: Symbol("y"), serverId: "h2", invoke: async () => { throw new Error("Unknown plugin rpc"); } }], fallbackInvoke: fallback, input });
  assert.equal(unknownRpc.code, "unsupported");
  assert.equal(HAS_RENAME.test("Unknown plugin rpc"), true);
  reg1.unregister(); reg2.unregister(); assert.equal(getRenameRpcPoolEntries(root).length, 0);
});

// ---------------------------------------------------------------------------
// RWS-02 (dispatch 207-B): real Windows .cmd -> grandchild process tree.
// No fake exec: a real temp paseo.cmd launches a real node.exe child that writes
// its own PID and plans a delayed side effect. The default production runner
// must terminate the WHOLE tree through taskkill /T /F, wait for exit, and only
// then report timeout/unknown; the grandchild must be dead and its delayed
// marker must never appear.
// ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const windowsRealTree = { skip: process.platform !== "win32", timeout: 40000 };

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

function makeRenameTreeFixture(t, { flood = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "rws-207b-rename-tree-"));
  // 220-B (219-Z1-03 sweep): cleanup failure must fail the test; bounded retry absorbs transient Windows locks.
  t.after(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
  const pidFile = join(dir, "grandchild.pid");
  const markFile = join(dir, "late-side-effect.marker");
  const scriptPath = join(dir, flood ? "grandchild-flood.mjs" : "grandchild.mjs");
  const body = flood
    ? [
        "import { writeFileSync } from 'node:fs';",
        "writeFileSync(process.env.RWS_TEST_PID_FILE, String(process.pid));",
        "setTimeout(() => { writeFileSync(process.env.RWS_TEST_MARK_FILE, 'late'); }, 3500);",
        "const chunk = 'x'.repeat(65536);",
        "for (let i = 0; i < 48; i += 1) process.stdout.write(chunk);",
        "setInterval(() => {}, 1000);",
      ].join("\n")
    : [
        "import { writeFileSync } from 'node:fs';",
        "writeFileSync(process.env.RWS_TEST_PID_FILE, String(process.pid));",
        "setTimeout(() => { writeFileSync(process.env.RWS_TEST_MARK_FILE, 'late'); }, 3500);",
        "setInterval(() => {}, 1000);",
      ].join("\n");
  writeFileSync(scriptPath, body, "utf8");
  // Real Windows batch shim shaped like the installed resources/bin/paseo.cmd:
  // cmd.exe stays the direct child and the actual CLI runs as a node.exe grandchild.
  const cmdPath = join(dir, "paseo.cmd");
  writeFileSync(cmdPath, `@echo off\r\n"${process.execPath}" "${scriptPath}"\r\n`, "utf8");
  return { dir, pidFile, markFile, cmdPath };
}

async function withTreeEnv(fixture, run) {
  const previousPid = process.env.RWS_TEST_PID_FILE;
  const previousMark = process.env.RWS_TEST_MARK_FILE;
  process.env.RWS_TEST_PID_FILE = fixture.pidFile;
  process.env.RWS_TEST_MARK_FILE = fixture.markFile;
  try {
    return await run();
  } finally {
    if (previousPid === undefined) delete process.env.RWS_TEST_PID_FILE;
    else process.env.RWS_TEST_PID_FILE = previousPid;
    if (previousMark === undefined) delete process.env.RWS_TEST_MARK_FILE;
    else process.env.RWS_TEST_MARK_FILE = previousMark;
  }
}

test("RWS-02 real Windows process tree: rename timeout kills cmd.exe AND its node.exe grandchild, waits for exit and returns timeout/unknown with no delayed side effect", windowsRealTree, async (t) => {
  const fixture = makeRenameTreeFixture(t);
  const startedAt = Date.now();
  const result = await withTreeEnv(fixture, () => renameSessionOnHost({
    agentId: ID,
    title: "整树终止回归",
    env: { PASEO_CLI: fixture.cmdPath },
    exists: () => true,
    timeoutMs: 1500,
  }));
  const elapsedMs = Date.now() - startedAt;
  assert.equal(result.ok, false);
  assert.equal(result.code, "timeout", `timeout returns structured timeout result: ${JSON.stringify(result)}`);
  assert.equal(result.outcomeUnknown, true, "timeout never claims the rename failed cleanly; result is unknown");
  assert.match(result.message, /结果未知.*未自动重发/);
  assert.ok(elapsedMs >= 1400 && elapsedMs < 8000, `timeout fired at the configured budget and returned promptly after tree kill (${elapsedMs}ms)`);
  assert.ok(existsSync(fixture.pidFile), "the real node.exe grandchild started and wrote its PID through the .cmd shim");
  const grandchildPid = Number.parseInt(readFileSync(fixture.pidFile, "utf8"), 10);
  assert.ok(Number.isInteger(grandchildPid) && grandchildPid > 0, `valid grandchild PID (${grandchildPid})`);
  assert.notEqual(grandchildPid, process.pid);
  assert.equal(processAlive(grandchildPid), false, `grandchild PID ${grandchildPid} must already be dead when the timeout result returns (whole-tree termination waited for exit)`);
  const waitUntil = startedAt + 4200;
  if (Date.now() < waitUntil) await sleep(waitUntil - Date.now());
  assert.equal(existsSync(fixture.markFile), false, "the orphaned grandchild's delayed side effect never ran after timeout");
  assert.equal(processAlive(grandchildPid), false, "grandchild stays dead after the delayed-side-effect window");
});

test("RWS-02 real Windows process tree: stdout exceeding the 1 MiB cap terminates the whole tree, waits for exit and returns timeout/unknown before the 8s timeout", windowsRealTree, async (t) => {
  const fixture = makeRenameTreeFixture(t, { flood: true });
  const startedAt = Date.now();
  const result = await withTreeEnv(fixture, () => renameSessionOnHost({
    agentId: ID,
    title: "超缓冲整树终止",
    env: { PASEO_CLI: fixture.cmdPath },
    exists: () => true,
    timeoutMs: 8000,
  }));
  const elapsedMs = Date.now() - startedAt;
  assert.equal(result.ok, false);
  assert.equal(result.code, "timeout", `buffer overflow maps to timeout/unknown: ${JSON.stringify(result)}`);
  assert.equal(result.outcomeUnknown, true);
  assert.ok(elapsedMs < 6000, `buffer overflow aborted long before the 8s timeout budget (${elapsedMs}ms)`);
  assert.ok(existsSync(fixture.pidFile), "the flooding node.exe grandchild wrote its PID");
  const grandchildPid = Number.parseInt(readFileSync(fixture.pidFile, "utf8"), 10);
  assert.ok(Number.isInteger(grandchildPid) && grandchildPid > 0);
  assert.equal(processAlive(grandchildPid), false, `grandchild PID ${grandchildPid} must be dead after buffer-overflow tree termination`);
  const waitUntil = startedAt + 4200;
  if (Date.now() < waitUntil) await sleep(waitUntil - Date.now());
  assert.equal(existsSync(fixture.markFile), false, "flooding grandchild's delayed side effect never ran");
});
