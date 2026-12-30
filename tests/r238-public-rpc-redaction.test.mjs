// R238 (D-R1 + S-R1) — every server-side dynamic text exit of the two public
// Paseo RPCs must pass the ONE shared private-text redaction authority.
// Regression suite first run against the unfixed 0.23.0 tree as the red baseline.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import contribute from "../index.server.ts";
import { removeProjectRpc, renameSessionRpc } from "../shared/contracts.ts";
import { removalErrorCodeOf } from "../shared/removal-errors.ts";
import { normalizeSessionRenameTitle } from "../shared/session-rename.ts";

const ID = "123e4567-e89b-42d3-a456-426614174000";
const LOCAL_ID = "srv_local";
// Synthetic (non-credential) canary values used only to prove redaction.
const BEARER_CANARY =
  "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhbGljZSJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";
const WIN_PRIVATE = String.raw`C:\Users\alice\private-repo`;
const POSIX_PRIVATE = "/home/alice/private-repo/secret.txt";
const EMAIL_CANARY = "alice@example.com";
const PASSWORD_CANARY = "syntheticPass123";
const FORBIDDEN = [
  "alice",
  "private-repo",
  "secret.txt",
  "example.com",
  "eyJhbGci",
  "SflKxwR",
  "syntheticPass123",
  "syntheticPGPASS123",
  "stack-secret",
  "stack.js",
];

function assertNoLeak(value, label) {
  const text = String(value ?? "");
  for (const forbidden of FORBIDDEN) {
    assert.equal(text.includes(forbidden), false, `${label}: leaked private fragment ${forbidden}: ${text}`);
  }
}

function captureContribution(hostId = LOCAL_ID) {
  const handlers = new Map();
  const server = {
    host: { id: hostId, label: "r238-test-host" },
    handle(contract, handler) {
      handlers.set(contract.name, handler);
    },
  };
  const cleanup = contribute(server);
  return { handlers, cleanup };
}

/** Minimal caller-scoped public API double: only the surface the handlers consume. */
function createPaseoDouble(options = {}) {
  const calls = { remove: [], client: [], update: [], remoteDispose: 0 };
  const remoteApi = {
    projects: {
      async remove(projectId, removeOptions) {
        calls.remove.push({ projectId, options: removeOptions, remote: true });
        if (options.remoteRemoveError !== undefined) throw options.remoteRemoveError;
        if (typeof options.remoteRemoveResult === "function") return options.remoteRemoveResult(projectId, removeOptions);
        return options.remoteRemoveResult ?? { status: "removed", removedWorkspaceIds: ["ws_remote"] };
      },
    },
    agents: { ref() { throw new Error("remote rename must not be used by removal tests"); } },
    hosts: {},
    async dispose() {
      calls.remoteDispose += 1;
    },
  };
  const localApi = {
    projects: {
      async remove(projectId, removeOptions) {
        calls.remove.push({ projectId, options: removeOptions });
        if (options.removeError !== undefined) throw options.removeError;
        if (typeof options.removeResult === "function") return options.removeResult(projectId, removeOptions);
        return options.removeResult ?? { status: "removed", removedWorkspaceIds: ["ws_local"] };
      },
    },
    agents: {
      ref(agentId) {
        return {
          async update(patch, updateOptions) {
            calls.update.push({ agentId, patch, options: updateOptions });
            if (options.updateError !== undefined) throw options.updateError;
          },
        };
      },
    },
    hosts: {
      async client(serverId) {
        calls.client.push(serverId);
        if (options.clientError !== undefined) throw options.clientError;
        return remoteApi;
      },
    },
    async dispose() {},
  };
  return { paseo: localApi, calls };
}

function context(paseo) {
  return { paseo, account: {}, origin: {} };
}

test("R238 D-R1: local projects.remove rejection sanitizes directory_left_behind paths, email, Bearer token and embedded stack in RWS_TARGET_REJECTED", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(removeProjectRpc.name);
  const hostError = new Error(
    `[RWS_ROUTE_UNAVAILABLE] directory_left_behind: owner ${EMAIL_CANARY} Authorization: Bearer ${BEARER_CANARY} failed to dispose ${WIN_PRIVATE} and ${POSIX_PRIVATE}\n` +
      `    at disposeBacking (${WIN_PRIVATE}\\dist\\archive.js:10:5)\n` +
      `    at stackOnlySecret (/home/alice/stack-secret/stack.js:1:1)`,
  );
  hostError.stack = `Error: directory_left_behind\n    at disposeBacking (${WIN_PRIVATE}\\dist\\archive.js:10:5)`;
  const double = createPaseoDouble({ removeError: hostError });
  await assert.rejects(
    () => handler({ serverId: LOCAL_ID, projectId: "proj_r238" }, context(double.paseo)),
    (error) => {
      assert.equal(removalErrorCodeOf(error), "RWS_TARGET_REJECTED");
      assert.match(error.message, /^\[RWS_TARGET_REJECTED\] /);
      assert.ok(error.message.includes("directory_left_behind"), `safe machine reason survives: ${error.message}`);
      assert.ok(error.message.includes("[路径已隐藏]"), `private paths are replaced: ${error.message}`);
      assert.ok(error.message.includes("[redacted]"), `credentials/tokens are replaced: ${error.message}`);
      assert.ok(error.message.includes("[邮箱已隐藏]"), `emails are replaced: ${error.message}`);
      assertNoLeak(error.message, "RWS_TARGET_REJECTED detail");
      assert.equal(error.message.includes("RWS_ROUTE_UNAVAILABLE"), false, "raw host machine code is not echoed");
      assert.doesNotMatch(error.message, /disposeBacking|archive\.js|stackOnlySecret|stack\.js|\\n\s+at\s/);
      assert.ok(error.message.length <= 800, `bounded to 800 chars: ${error.message.length}`);
      return true;
    },
  );
  assert.equal(double.calls.remove.length, 1, "a rejection is final and never retried");
  assert.equal(double.calls.remove[0].options?.force, false);
});

test("R238 D-R1: Error/string/plain-object carriers and routed rejections all stay redacted under RWS_TARGET_REJECTED", async () => {
  const carriers = [
    new Error(`directory_left_behind: ${WIN_PRIVATE} ${EMAIL_CANARY} Authorization: Bearer ${BEARER_CANARY}`),
    `directory_left_behind: ${POSIX_PRIVATE} bob.owner@example.com password=${PASSWORD_CANARY}`,
    { message: `directory_left_behind: ${WIN_PRIVATE} ${POSIX_PRIVATE} carol@example.com Bearer ${BEARER_CANARY}` },
    { message: `ENOENT: ${POSIX_PRIVATE}\n    at stackOnlySecret (/home/alice/stack-secret/stack.js:1:1)` },
  ];
  for (const carrier of carriers) {
    for (const routed of [false, true]) {
      const { handlers } = captureContribution(routed ? "srv_relay" : LOCAL_ID);
      const handler = handlers.get(removeProjectRpc.name);
      const double = createPaseoDouble(routed ? { remoteRemoveError: carrier } : { removeError: carrier });
      const input = routed
        ? { serverId: "srv_target", projectId: "proj_remote" }
        : { serverId: LOCAL_ID, projectId: "proj_local" };
      await assert.rejects(
        () => handler(input, context(double.paseo)),
        (error) => {
          assert.equal(removalErrorCodeOf(error), "RWS_TARGET_REJECTED", `routed=${routed}: ${error.message}`);
          assert.match(error.message, /^\[RWS_TARGET_REJECTED\] /);
          assert.ok(error.message.includes("directory_left_behind") || error.message.includes("ENOENT"));
          assertNoLeak(error.message, `routed=${routed} carrier=${JSON.stringify(carrier).slice(0, 48)}`);
          assert.ok(error.message.length <= 800);
          return true;
        },
      );
      assert.equal(double.calls.remove.length, 1);
      if (routed) assert.equal(double.calls.remoteDispose, 1, "routed child API is still disposed on rejection");
    }
  }
});

test("R238 D-R1: overlong rejection detail is redacted before truncation so a path straddling the 800-char cap cannot leak", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(removeProjectRpc.name);
  const prefix = "neutral ".repeat(95); // 760 chars: plain slicing at the 800 budget would expose the path.
  const hostError = new Error(
    `${prefix}${WIN_PRIVATE} ${EMAIL_CANARY} Authorization: Bearer ${BEARER_CANARY} ${"tail ".repeat(240)}`,
  );
  const double = createPaseoDouble({ removeError: hostError });
  await assert.rejects(
    () => handler({ serverId: LOCAL_ID, projectId: "proj_long" }, context(double.paseo)),
    (error) => {
      assert.equal(removalErrorCodeOf(error), "RWS_TARGET_REJECTED");
      assert.ok(error.message.length <= 800, `capped to 800 chars: ${error.message.length}`);
      assert.ok(error.message.includes("[路径已隐藏]"), `redaction precedes truncation: ${error.message.slice(720)}`);
      assert.equal(error.message.includes("C:\\Users"), false, "no partial Windows path at the cut");
      assertNoLeak(error.message, "overlong rejection detail");
      assert.ok(error.message.endsWith("…"), "truncation marker appended when capped");
      return true;
    },
  );
});

test("R238 D-R1: RWS_ROUTE_UNAVAILABLE interpolated serverId is sanitized and bounded", async () => {
  const { handlers } = captureContribution(LOCAL_ID);
  const handler = handlers.get(removeProjectRpc.name);
  const hostileId = `${EMAIL_CANARY} Authorization: Bearer ${BEARER_CANARY} ${WIN_PRIVATE} ${POSIX_PRIVATE}`;
  const clientError = Object.assign(new Error(`Host ${hostileId} is offline at ${WIN_PRIVATE}`), { code: "host_offline" });
  const double = createPaseoDouble({ clientError });
  await assert.rejects(
    () => handler({ serverId: hostileId, projectId: "proj_remote" }, context(double.paseo)),
    (error) => {
      assert.equal(removalErrorCodeOf(error), "RWS_ROUTE_UNAVAILABLE");
      assert.match(error.message, /^\[RWS_ROUTE_UNAVAILABLE\] 无法路由到目标主机 /);
      assert.ok(error.message.includes("（请确认该主机已配对且在线）"), `fixed route guidance survives: ${error.message}`);
      assert.ok(error.message.includes("[路径已隐藏]"), `serverId path hidden: ${error.message}`);
      assert.ok(error.message.includes("[redacted]"), `serverId token hidden: ${error.message}`);
      assert.ok(error.message.includes("[邮箱已隐藏]"), `serverId email hidden: ${error.message}`);
      assertNoLeak(error.message, "route unavailable serverId");
      assert.equal(error.message.includes("Host "), false, "raw host route error is never echoed");
      assert.ok(error.message.length <= 800);
      return true;
    },
  );
  assert.equal(double.calls.remove.length, 0, "route acquisition failure happens before any remove call");

  const longId = "hostid-".repeat(260); // 1,820 chars of harmless identifier text
  const longDouble = createPaseoDouble({
    clientError: Object.assign(new Error("Unknown host"), { code: "host_unknown" }),
  });
  await assert.rejects(
    () => handler({ serverId: longId, projectId: "proj_remote_long" }, context(longDouble.paseo)),
    (error) => {
      assert.equal(removalErrorCodeOf(error), "RWS_ROUTE_UNAVAILABLE");
      assert.ok(error.message.length <= 800, `route message bounded to 800 chars: ${error.message.length}`);
      assert.ok(error.message.startsWith("[RWS_ROUTE_UNAVAILABLE] 无法路由到目标主机 "));
      return true;
    },
  );
});

test("R238 D-R1/S-R1: blocked warnings sanitize every dynamic field (workspaceId/pluginName/message) incl POSIX/Bearer/stack and bound long text while force flow is unchanged", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(removeProjectRpc.name);
  const blocked = [
    {
      workspaceId: `ws-${WIN_PRIVATE}-${EMAIL_CANARY}`,
      warnings: [
        {
          code: "directory_left_behind",
          message:
            `${EMAIL_CANARY} Authorization: Bearer ${BEARER_CANARY} PGPASSWORD=syntheticPGPASS123 failed at ` +
            `${WIN_PRIVATE} and ${POSIX_PRIVATE}\n    at stackOnlySecret (/home/alice/stack-secret/stack.js:1:1)`,
          plugin: { id: "git-guard", name: `Git Guard ${WIN_PRIVATE} ${EMAIL_CANARY}` },
        },
      ],
    },
    {
      workspaceId: "ws_long",
      warnings: [
        {
          code: "fs.eacces",
          message: `${"neutral ".repeat(60)}${WIN_PRIVATE} ${EMAIL_CANARY} Bearer ${BEARER_CANARY}`,
        },
      ],
    },
  ];
  const removed = { status: "removed", removedWorkspaceIds: ["ws_recovered"] };
  const double = createPaseoDouble({
    removeResult: (_projectId, options) =>
      options?.force === true ? removed : { status: "blocked", blocked, removedWorkspaceIds: [] },
  });

  const first = await handler({ serverId: LOCAL_ID, projectId: "proj_warn", force: false }, context(double.paseo));
  assert.equal(first.ok, false);
  assert.equal(first.status, "blocked");
  assert.equal(first.code, "RWS_PROJECT_REMOVE_BLOCKED");
  assert.equal(Array.isArray(first.warnings), true);
  assert.equal(first.warnings.length, 2, "all workspace warnings are still surfaced");
  assertNoLeak(JSON.stringify(first), "blocked response");
  assert.ok(first.warnings[0].message.includes("[路径已隐藏]"), `warning path placeholder: ${first.warnings[0].message}`);
  assert.ok(first.warnings[0].message.includes("[redacted]"), `warning credential placeholder: ${first.warnings[0].message}`);
  assert.ok(first.warnings[0].message.includes("[邮箱已隐藏]"), `warning email placeholder: ${first.warnings[0].message}`);
  assert.doesNotMatch(first.warnings[0].message, /stackOnlySecret|stack\.js|\bat\s+stack/);
  for (const warning of first.warnings) {
    assert.ok(warning.workspaceId.length > 0 && warning.workspaceId.length <= 200, `workspaceId bounded: ${warning.workspaceId.length}`);
    assert.ok(warning.message.length > 0 && warning.message.length <= 300, `message bounded: ${warning.message.length}`);
  }
  assert.ok(first.warnings[0].pluginName && first.warnings[0].pluginName.length <= 80);
  assert.ok(first.warnings[1].message.length <= 300, `long warning capped: ${first.warnings[1].message.length}`);
  assert.equal(first.warnings[1].message.includes("C:\\Users"), false, "long warning has no path fragment at the cut");
  assert.equal(double.calls.remove.length, 1);
  assert.equal(double.calls.remove[0].options?.force, false, "first attempt never auto-forces");

  const forced = await handler({ serverId: LOCAL_ID, projectId: "proj_warn", force: true }, context(double.paseo));
  assert.deepEqual(forced, { removedWorkspaceIds: ["ws_recovered"] });
  assert.equal(double.calls.remove.length, 2);
  assert.equal(double.calls.remove[1].options?.force, true, "force:true reaches projects.remove only on explicit confirmation");

  const alwaysBlocked = createPaseoDouble({
    removeResult: { status: "blocked", blocked, removedWorkspaceIds: [] },
  });
  await assert.rejects(
    () => handler({ serverId: LOCAL_ID, projectId: "proj_warn", force: true }, context(alwaysBlocked.paseo)),
    (error) => {
      assert.equal(removalErrorCodeOf(error), "RWS_TARGET_REJECTED");
      assert.match(error.message, /强制移除仍被目标主机阻止/);
      assertNoLeak(error.message, "forced terminal rejection");
      return true;
    },
  );
});

test("R238 D-R1: session.rename never echoes hostile host errors from any classification branch", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(renameSessionRpc.name);
  const payload = `${WIN_PRIVATE} ${POSIX_PRIVATE} ${EMAIL_CANARY} Authorization: Bearer ${BEARER_CANARY} password=${PASSWORD_CANARY}`;
  const cases = [
    [new Error(`Agent is archived ${payload}`), "archived", "该会话已归档，无法重命名。", undefined],
    [new Error(`Agent ${ID} not found ${payload}`), "not_found", "该会话不存在或已被删除，无法重命名。", undefined],
    [
      Object.assign(new Error(`No response to update_agent_request ${payload}`), { code: "DAEMON_REQUEST_TIMEOUT" }),
      "timeout",
      "重命名请求超时，结果未知，未自动重发。请先查看会话标题是否已更新，再决定是否重试。",
      true,
    ],
    [
      new Error(`Transport not connected ${payload}`),
      "unknown_outcome",
      "重命名请求可能已发出但连接中断，结果未知，未自动重发。请先查看会话标题是否已更新，再决定是否重试。",
      true,
    ],
    [new Error(`boom ${payload}\n    at stackOnlySecret (/home/alice/stack-secret/stack.js:1:1)`), "failed", "重命名失败，会话标题未确认更新。请稍后重试。", undefined],
  ];
  for (const [error, expectedCode, expectedMessage, expectedUnknown] of cases) {
    const double = createPaseoDouble({ updateError: error });
    const result = await handler({ agentId: ID, title: "新名" }, context(double.paseo));
    assert.equal(result.ok, false);
    assert.equal(result.code, expectedCode);
    assert.equal(result.message, expectedMessage, "fixed Chinese verdict is preserved verbatim");
    assertNoLeak(result.message, `rename ${expectedCode}`);
    if (expectedUnknown === true) assert.equal(result.outcomeUnknown, true);
    else assert.equal(result.outcomeUnknown, undefined);
    assert.equal(double.calls.update.length, 1, "rename is attempted once and never resent");
  }
  const invalid = await handler({ agentId: "--name=x", title: payload }, context(createPaseoDouble().paseo));
  assert.equal(invalid.code, "invalid_agent");
  assertNoLeak(invalid.message, "rename invalid input");
});

test("R238 S-R1: dead summary helper and retired validation-only code are removed while mixed-version wire codes remain", async () => {
  const serverModule = await import("../server/public-paseo-rpc.ts");
  assert.equal(
    Object.prototype.hasOwnProperty.call(serverModule, "summarizeBlockedRemoval"),
    false,
    "zero-production-reference summary helper is deleted",
  );
  const source = readFileSync(new URL("../shared/session-rename.ts", import.meta.url), "utf8");
  const validationType = source.slice(
    source.indexOf("export type SessionTitleValidation"),
    source.indexOf("export function normalizeSessionRenameTitle"),
  );
  assert.ok(validationType.length > 0);
  assert.equal(
    validationType.includes('"invalid_characters"'),
    false,
    "retired CLI-only validation code is no longer advertised by the validator result",
  );
  const wireType = source.slice(
    source.indexOf("export type RenameSessionErrorCode"),
    source.indexOf("export interface RenameSessionRpcInput"),
  );
  for (const legacy of ['"invalid_characters"', '"windows_cmd_quote"', '"cli_missing"']) {
    assert.ok(wireType.includes(legacy), `mixed-version wire compatibility code stays: ${legacy}`);
  }
  assert.deepEqual(
    normalizeSessionRenameTitle("第一行\n第二行\u0000"),
    { ok: true, title: "第一行\n第二行\u0000" },
    "control characters/newlines remain valid structured title content",
  );
});
