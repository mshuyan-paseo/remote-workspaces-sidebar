// R238 R2 cross-machine review (M1–M4) — regression suite first run against
// the unfixed 0c3ddf0f tree as the red baseline:
//   M1 nested/recombined [RWS_*] machine codes must be stripped to a fixed point.
//   M2 ANSI/control/zero-width/Unicode line separators must not bypass stack removal.
//   M3 warnings[].code must never pass raw credentials/controls/[RWS_*] through.
//   M4 every removedWorkspaceIds success entry must pass the same sanitizer.
import assert from "node:assert/strict";
import { test } from "node:test";
import contribute from "../index.server.ts";
import { removeProjectRpc } from "../shared/contracts.ts";
import { removalErrorCodeOf } from "../shared/removal-errors.ts";

const LOCAL_ID = "srv_local";
// Synthetic non-live canary values used only to prove redaction.
const BEARER_CANARY =
  "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhbGljZSJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";
const GH_CANARY = "ghp_A1b2c3D4e5F6g7H8i9J0k1L2m3N4o5P6Q7r8";
const AWS_CANARY = "AKIAIOSFODNN7EXAMPLE";
const AWS_CANARY_2 = "AKIA1234567890ABCDEF";
const WIN_PRIVATE = String.raw`C:\Users\alice\private-repo`;
const POSIX_PRIVATE = "/home/alice/private-repo/secret.txt";
const EMAIL_CANARY = "alice@example.com";

function captureContribution(hostId = LOCAL_ID) {
  const handlers = new Map();
  const server = {
    host: { id: hostId, label: "r238-r2-test-host" },
    handle(contract, handler) {
      handlers.set(contract.name, handler);
    },
  };
  const cleanup = contribute(server);
  return { handlers, cleanup };
}

function createPaseoDouble(options = {}) {
  const calls = { remove: [], client: [], remoteDispose: 0 };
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
    agents: { ref() { throw new Error("rename must not be used by removal tests"); } },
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

function assertNoControlOrFormatChars(text, label) {
  assert.equal(
    /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u206F\uFEFF]/.test(text),
    false,
    `${label}: control/format characters survived: ${JSON.stringify(text)}`,
  );
  assert.equal(/\u001B/.test(text), false, `${label}: ESC survived: ${JSON.stringify(text)}`);
}

test("R238 R2 M1: nested/lowercase/unclosed [RWS_*] machine codes reach a fixed point in RWS_TARGET_REJECTED detail", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(removeProjectRpc.name);
  const cases = [
    ["prefix [RWS_[RWS_X]ROUTE_UNAVAILABLE] suffix", ["[RWS_", "ROUTE_UNAVAILABLE"], true],
    ["prefix [rws_[rws_x]route_unavailable] suffix", ["[rws_", "route_unavailable"], true],
    ["prefix [RWS_[RWS_[RWS_X]Y]ROUTE_UNAVAILABLE] suffix", ["[RWS_", "ROUTE_UNAVAILABLE"], true],
    ["prefix [RWS_[rws_x]ROUTE_UNAVAILABLE] suffix", ["[RWS_", "ROUTE_UNAVAILABLE"], true],
    ["prefix [RWS_UNCLOSED suffix", ["[RWS_", "RWS_UNCLOSED"], false],
  ];
  for (const [payload, forbidden, keepsSuffix] of cases) {
    const double = createPaseoDouble({ removeError: new Error(payload) });
    await assert.rejects(
      () => handler({ serverId: LOCAL_ID, projectId: "proj_m1" }, context(double.paseo)),
      (error) => {
        assert.equal(removalErrorCodeOf(error), "RWS_TARGET_REJECTED");
        assert.match(error.message, /^\[RWS_TARGET_REJECTED\] /);
        const detail = error.message.replace(/^\[RWS_TARGET_REJECTED\]\s+/, "");
        assert.equal(/\[rws_/i.test(detail), false, `[RWS_*] injection survived: ${error.message}`);
        for (const token of forbidden) {
          assert.equal(detail.toLowerCase().includes(token.toLowerCase()), false, `code fragment ${token} survived: ${detail}`);
        }
        assert.ok(detail.includes("prefix"), `benign prose survives: ${detail}`);
        if (keepsSuffix) assert.ok(detail.includes("suffix"), `benign suffix survives: ${detail}`);
        return true;
      },
    );
  }
  const routed = captureContribution("srv_relay");
  const routedHandler = routed.handlers.get(removeProjectRpc.name);
  const routedDouble = createPaseoDouble({
    remoteRemoveError: new Error("remote [RWS_[RWS_X]ROUTE_UNAVAILABLE] [rws_low] done"),
  });
  await assert.rejects(
    () => routedHandler({ serverId: "srv_target", projectId: "proj_m1_remote" }, context(routedDouble.paseo)),
    (error) => {
      assert.equal(removalErrorCodeOf(error), "RWS_TARGET_REJECTED");
      const detail = error.message.replace(/^\[RWS_TARGET_REJECTED\]\s+/, "");
      assert.equal(/\[rws_/i.test(detail), false, `routed [RWS_*] injection survived: ${error.message}`);
      assert.equal(/route_unavailable/i.test(detail), false, `routed machine code survived: ${detail}`);
      assert.ok(detail.includes("remote") && detail.includes("done"));
      return true;
    },
  );
  assert.equal(routedDouble.calls.remoteDispose, 1);
});

test("R238 R2 M1: nested [RWS_*] is stripped from RWS_ROUTE_UNAVAILABLE serverId interpolation", async () => {
  const { handlers } = captureContribution(LOCAL_ID);
  const handler = handlers.get(removeProjectRpc.name);
  const hostileId = "relay-[RWS_[RWS_X]ROUTE_UNAVAILABLE]-[rws_lower]target";
  const double = createPaseoDouble({
    clientError: Object.assign(new Error("host_offline"), { code: "host_offline" }),
  });
  await assert.rejects(
    () => handler({ serverId: hostileId, projectId: "proj_route_m1" }, context(double.paseo)),
    (error) => {
      assert.equal(removalErrorCodeOf(error), "RWS_ROUTE_UNAVAILABLE");
      assert.match(error.message, /^\[RWS_ROUTE_UNAVAILABLE\] 无法路由到目标主机 /);
      const detail = error.message.replace(/^\[RWS_ROUTE_UNAVAILABLE\]\s+/, "");
      assert.equal(/\[rws_/i.test(detail), false, `serverId leaked [RWS_*]: ${error.message}`);
      assert.equal(/route_unavailable/i.test(detail), false, `serverId leaked machine-code text: ${detail}`);
      assert.ok(detail.includes("relay-") && detail.includes("target"), `benign label survives: ${detail}`);
      assert.ok(detail.includes("（请确认该主机已配对且在线）"));
      return true;
    },
  );
  assert.equal(double.calls.remove.length, 0);
});

test("R238 R2 M1: nested/lowercase [RWS_*] is stripped from blocked workspaceId/message/pluginName", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(removeProjectRpc.name);
  const blocked = [
    {
      workspaceId: "ws-[RWS_[RWS_X]ROUTE_UNAVAILABLE]-[rws_lower]",
      warnings: [
        {
          code: "safe.code",
          message: "visible [RWS_[RWS_X]ROUTE_UNAVAILABLE] [rws_low] tail",
          plugin: { id: "p", name: "Plugin [RWS_[RWS_X]ROUTE_UNAVAILABLE] [rws_low]" },
        },
      ],
    },
  ];
  const double = createPaseoDouble({
    removeResult: { status: "blocked", blocked, removedWorkspaceIds: [] },
  });
  const result = await handler({ serverId: LOCAL_ID, projectId: "proj_warn_m1", force: false }, context(double.paseo));
  assert.equal(result.ok, false);
  assert.equal(result.status, "blocked");
  assert.equal(result.code, "RWS_PROJECT_REMOVE_BLOCKED");
  const serialized = JSON.stringify(result);
  assert.equal(/\[rws_/i.test(serialized), false, `blocked response leaked [RWS_*]: ${serialized}`);
  assert.equal(/route_unavailable/i.test(serialized), false, `blocked response leaked machine-code text: ${serialized}`);
  assert.ok(result.warnings[0].message.includes("visible"));
  assert.ok(result.warnings[0].message.includes("tail"));
  assert.ok(result.warnings[0].workspaceId.includes("ws-"));
  assert.ok(result.warnings[0].pluginName.startsWith("Plugin"));
});

test("R238 R2 M2: ANSI/OSC/control/zero-width bytes are removed and Unicode separators cannot hide stack frames", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(removeProjectRpc.name);
  const messageWithStack = [
    `\u001B[31m\u001B]0;ignored-window-title\u0007dir\u200Bectory_\u200Cleft_\u200Dbehind\u2060\u0000\u0007: ${WIN_PRIVATE} for ${EMAIL_CANARY}\u001B[0m`,
    "    at secretFn (node:internal/process/task_queues:95:5)",
    "at secondFn (node:internal/process/task_queues:96:5)",
    "at thirdFn (node:internal/timers:1:1)",
    "at fourthFn (node:internal/fs:1:1)",
    "at fifthFn (node:internal/net:1:1)",
  ].join("\u2028");
  const separatorsVariant = messageWithStack
    .replace("\u2028    at secretFn", "\u2029    at secretFn")
    .replace("\u2028at secondFn", "\u000Bat secondFn")
    .replace("\u2028at thirdFn", "\u000Cat thirdFn")
    .replace("\u2028at fourthFn", "\u0085at fourthFn")
    .replace("\u2028at fifthFn", "\u2028at fifthFn");
  const double = createPaseoDouble({ removeError: new Error(separatorsVariant) });
  await assert.rejects(
    () => handler({ serverId: LOCAL_ID, projectId: "proj_m2" }, context(double.paseo)),
    (error) => {
      assert.equal(removalErrorCodeOf(error), "RWS_TARGET_REJECTED");
      assert.match(error.message, /^\[RWS_TARGET_REJECTED\] /);
      assertNoControlOrFormatChars(error.message, "M2 rejection");
      assert.ok(error.message.includes("directory_left_behind"), `zero-width-joined prose is restored: ${error.message}`);
      assert.ok(error.message.includes("[路径已隐藏]"), `private path redacted after normalization: ${error.message}`);
      for (const forbidden of [
        "ignored-window-title",
        "secretFn",
        "secondFn",
        "thirdFn",
        "fourthFn",
        "fifthFn",
        "node:internal",
        "task_queues",
        "timers:1",
        "fs:1",
        "net:1",
        "alice",
        "private-repo",
        "example.com",
      ]) {
        assert.equal(error.message.includes(forbidden), false, `M2 leaked ${forbidden}: ${JSON.stringify(error.message)}`);
      }
      return true;
    },
  );

  const leadingFrame = `\u001B[31m\u009B32ma\u200Bt\u0000 secretFn (node:internal/process/task_queues:95:5)\u2028\u2029\u000B\u000C\u0085dir\u200Bectory_left_behind ${POSIX_PRIVATE}\u001B[0m\u200D\uFEFF`;
  const leadingDouble = createPaseoDouble({ removeError: new Error(leadingFrame) });
  await assert.rejects(
    () => handler({ serverId: LOCAL_ID, projectId: "proj_m2_leading" }, context(leadingDouble.paseo)),
    (error) => {
      assert.equal(removalErrorCodeOf(error), "RWS_TARGET_REJECTED");
      assertNoControlOrFormatChars(error.message, "M2 leading frame");
      assert.ok(error.message.includes("directory_left_behind"), `message after obfuscated stack frame survives: ${error.message}`);
      assert.ok(error.message.includes("[路径已隐藏]"));
      for (const forbidden of ["secretFn", "node:internal", "task_queues", "alice", "private-repo"]) {
        assert.equal(error.message.includes(forbidden), false, `M2 leading frame leaked ${forbidden}: ${JSON.stringify(error.message)}`);
      }
      return true;
    },
  );
});

test("R238 R2 M2: normalization also covers route target label and blocked warning fields", async () => {
  const route = captureContribution(LOCAL_ID);
  const routeHandler = route.handlers.get(removeProjectRpc.name);
  const hostileId = "relay\u001B[31m\u0000\u200B\u2028at secretFn (node:internal/process/task_queues:95:5)";
  const routeDouble = createPaseoDouble({
    clientError: Object.assign(new Error("host_offline"), { code: "host_offline" }),
  });
  await assert.rejects(
    () => routeHandler({ serverId: hostileId, projectId: "proj_route_m2" }, context(routeDouble.paseo)),
    (error) => {
      assert.equal(removalErrorCodeOf(error), "RWS_ROUTE_UNAVAILABLE");
      assertNoControlOrFormatChars(error.message, "M2 route label");
      assert.ok(error.message.includes("无法路由到目标主机 relay（请确认该主机已配对且在线）"), `route label keeps only first clean line: ${JSON.stringify(error.message)}`);
      assert.equal(/secretFn|node:internal|task_queues/.test(error.message), false, `route label leaked stack: ${error.message}`);
      return true;
    },
  );

  const { handlers } = captureContribution();
  const handler = handlers.get(removeProjectRpc.name);
  const blocked = [
    {
      workspaceId: "ws\u200B_\u0000ok\u001B[31m",
      warnings: [
        {
          code: "fs.eacces",
          message: `\u001B[31mEACCES\u001B[0m\u0007: open ${WIN_PRIVATE}\u2029at secretFn (node:internal/process/task_queues:95:5)`,
          plugin: { id: "p", name: "Git\u200B Guard\u0000\u001B[0m" },
        },
      ],
    },
  ];
  const double = createPaseoDouble({ removeResult: { status: "blocked", blocked, removedWorkspaceIds: [] } });
  const result = await handler({ serverId: LOCAL_ID, projectId: "proj_warn_m2", force: false }, context(double.paseo));
  assert.equal(result.status, "blocked");
  const serialized = JSON.stringify(result);
  assertNoControlOrFormatChars(serialized, "M2 blocked response");
  assert.equal(result.warnings[0].workspaceId, "ws_ok");
  assert.equal(result.warnings[0].pluginName, "Git Guard");
  assert.ok(result.warnings[0].message.startsWith("EACCES: open [路径已隐藏]"), `warning normalized then redacted: ${result.warnings[0].message}`);
  assert.equal(/secretFn|node:internal|task_queues|alice|private-repo/.test(serialized), false, `warning leaked stack/path: ${serialized}`);
});

test("R238 R2 M3: warnings[].code never passes raw credentials, controls or [RWS_*] through", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(removeProjectRpc.name);
  const rawCodes = [
    "agents.running",
    "fs.eacces",
    GH_CANARY,
    AWS_CANARY,
    AWS_CANARY_2,
    `auth\u0000token`,
    "[RWS_FAKE]",
    "[rws_[rws_x]route_unavailable]",
    "ghp_A1b2\u2026Q7r8",
    "bad code with spaces",
    "a".repeat(81),
    "auth",
  ];
  const blocked = [
    {
      workspaceId: "ws_codes",
      warnings: rawCodes.map((code, index) => ({ code, message: `warning ${index}` })),
    },
  ];
  const double = createPaseoDouble({ removeResult: { status: "blocked", blocked, removedWorkspaceIds: [] } });
  const result = await handler({ serverId: LOCAL_ID, projectId: "proj_warn_m3", force: false }, context(double.paseo));
  assert.equal(result.status, "blocked");
  assert.equal(result.code, "RWS_PROJECT_REMOVE_BLOCKED");
  assert.equal(result.warnings.length, rawCodes.length);
  assert.equal(result.warnings[0].code, "agents.running");
  assert.equal(result.warnings[1].code, "fs.eacces");
  assert.equal(result.warnings[11].code, "auth");
  for (let index = 2; index <= 10; index += 1) {
    assert.equal(
      result.warnings[index].code,
      "redacted_warning",
      `code #${index} must fall back to the safe fixed code: ${JSON.stringify(result.warnings[index].code)}`,
    );
  }
  const serialized = JSON.stringify(result);
  for (const forbidden of [
    GH_CANARY,
    AWS_CANARY,
    AWS_CANARY_2,
    "ghp_A1b2",
    "AKIA",
    "auth\u0000token",
    "[RWS_",
    "[rws_",
    "a".repeat(32),
  ]) {
    assert.equal(serialized.includes(forbidden), false, `M3 leaked ${JSON.stringify(forbidden)}: ${serialized}`);
  }
  assertNoControlOrFormatChars(serialized, "M3 blocked response");
  const codes = result.warnings.map((warning) => warning.code);
  for (const code of codes) {
    assert.equal(typeof code, "string");
    assert.match(code, /^[A-Za-z0-9._:-]{1,80}$/, `every emitted code is safe: ${code}`);
  }
});

test("R238 R2 M4: removedWorkspaceIds success entries are sanitized and empty/machine-code-only items are filtered", async () => {
  const maliciousIds = [
    "ws_keep",
    WIN_PRIVATE,
    POSIX_PRIVATE,
    EMAIL_CANARY,
    `Bearer ${BEARER_CANARY}`,
    `token=${GH_CANARY}`,
    GH_CANARY,
    "[RWS_FAKE]",
    "[RWS_[RWS_X]ROUTE_UNAVAILABLE]",
    "[rws_lower]",
    "ws\u0000\u200B\u001B[31mbad\u0007",
    "\u001B[31m\u0000\u200B",
    "   ",
    "",
  ];
  for (const routed of [false, true]) {
    const { handlers } = captureContribution(routed ? "srv_relay" : LOCAL_ID);
    const handler = handlers.get(removeProjectRpc.name);
    const removed = { status: "removed", removedWorkspaceIds: maliciousIds };
    const double = createPaseoDouble(routed ? { remoteRemoveResult: removed } : { removeResult: removed });
    const input = routed
      ? { serverId: "srv_target", projectId: "proj_m4_remote" }
      : { serverId: LOCAL_ID, projectId: "proj_m4_local" };
    const result = await handler(input, context(double.paseo));
    assert.equal(typeof result, "object");
    assert.equal(Object.prototype.hasOwnProperty.call(result, "removedWorkspaceIds"), true);
    assert.equal(Array.isArray(result.removedWorkspaceIds), true);
    assert.equal(result.removedWorkspaceIds[0], "ws_keep", "benign workspace ids are preserved verbatim");
    const serialized = JSON.stringify(result);
    for (const forbidden of [
      "alice",
      "private-repo",
      "secret.txt",
      "example.com",
      "eyJhbGci",
      "SflKxwR",
      "ghp_A1b2",
      GH_CANARY,
      "[RWS_",
      "[rws_",
      "ROUTE_UNAVAILABLE",
      "token=ghp",
      "Bearer eyJ",
    ]) {
      assert.equal(serialized.includes(forbidden), false, `M4${routed ? " routed" : ""} leaked ${JSON.stringify(forbidden)}: ${serialized}`);
    }
    assertNoControlOrFormatChars(serialized, `M4${routed ? " routed" : ""} success`);
    for (const id of result.removedWorkspaceIds) {
      assert.equal(typeof id, "string");
      assert.ok(id.length > 0 && id.length <= 200, `id bounded/non-empty: ${JSON.stringify(id)}`);
      assert.equal(id.trim(), id);
      assert.equal(/\[rws_/i.test(id), false, `id leaked [RWS_*]: ${id}`);
    }
    assert.ok(serialized.includes("[路径已隐藏]"), `path placeholder returned: ${serialized}`);
    assert.ok(serialized.includes("[邮箱已隐藏]"), `email placeholder returned: ${serialized}`);
    assert.ok(serialized.includes("[redacted]"), `credential placeholder returned: ${serialized}`);
    assert.ok(result.removedWorkspaceIds.length > 0 && result.removedWorkspaceIds.length < maliciousIds.length, "empty/machine-code-only entries are filtered");
    assert.ok(result.removedWorkspaceIds.includes("wsbad"), "controls/ANSI/zero-width are stripped from ids");
    assert.equal(double.calls.remove.length, 1);
    assert.equal(double.calls.remove[0].options?.force, false);
    if (routed) assert.equal(double.calls.remoteDispose, 1);
  }

  const { handlers } = captureContribution();
  const handler = handlers.get(removeProjectRpc.name);
  const allFiltered = createPaseoDouble({
    removeResult: { status: "removed", removedWorkspaceIds: ["[RWS_FAKE]", "[RWS_[RWS_X]ROUTE_UNAVAILABLE]", "\u001B[31m\u0000\u200B", "   ", ""] },
  });
  const empty = await handler({ serverId: LOCAL_ID, projectId: "proj_m4_empty" }, context(allFiltered.paseo));
  assert.deepEqual(empty, { removedWorkspaceIds: [] });
});
