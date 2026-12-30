// R222 Wave 2B — public Paseo 0.23.0 caller-scoped API migration tests.
// The doubles below implement only the public PluginHandlerContext.paseo surface
// the handlers consume (projects.remove, agents.ref().update, hosts.client),
// including caller-scope destruction after the handler returns.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DaemonRpcError } from "@getpaseo/client";
import contribute from "../index.server.ts";
import { removeProjectRpc, renameSessionRpc } from "../shared/contracts.ts";
import { removalErrorCodeOf } from "../shared/removal-errors.ts";
import {
  REMOVE_RPC_TIMEOUT_MS,
  SESSION_RENAME_TIMEOUT_MS,
  classifyPublicRenameFailure,
  removeProjectWithPaseo,
  summarizeBlockedRemoval,
} from "../server/public-paseo-rpc.ts";

const ID = "123e4567-e89b-42d3-a456-426614174000";
const LOCAL_ID = "srv_local";
const CALL_SCOPE_ENDED = "Caller-scoped context.paseo cannot be used after its handler returned; use the current handler's context.paseo or server.paseo.";

function captureContribution(hostId = LOCAL_ID) {
  const handlers = new Map();
  let cleanup;
  const server = {
    host: { id: hostId, label: "test-host" },
    handle(contract, handler) {
      handlers.set(contract.name, handler);
    },
  };
  cleanup = contribute(server);
  return { handlers, cleanup };
}

/**
 * Faithful minimal 0.23.0 caller-scoped PaseoApi double.
 * After `disposeScope()`, touching the root API throws the host's real
 * CALL_SCOPE_ENDED message; nested calls record whether they occurred before
 * or after the handler returned.
 */
function createPaseoDouble(options = {}) {
  const {
    removeResult = { status: "removed", removedWorkspaceIds: ["ws_1", "ws_2"] },
    removeError = null,
    updateError = null,
    clientError = null,
    remoteRemoveResult,
    remoteRemoveError = null,
    updateDeferred = false,
  } = options;
  const calls = { remove: [], update: [], ref: [], client: [], remoteDispose: 0, localDispose: 0 };
  const scope = { disposed: false, rootAccesses: 0, lateAccesses: 0, afterReturnCalls: 0 };
  const assertActive = () => {
    if (scope.disposed) {
      scope.lateAccesses += 1;
      throw new Error(CALL_SCOPE_ENDED);
    }
  };
  let releaseUpdate = null;
  let updateStarted;
  const updateStartedPromise = new Promise((resolve) => { updateStarted = resolve; });
  const remoteApi = {
    projects: {
      async remove(projectId, removeOptions) {
        assertActive();
        calls.remove.push({ projectId, options: removeOptions, remote: true });
        if (remoteRemoveError) throw remoteRemoveError;
        const configured = remoteRemoveResult ?? removeResult;
        return typeof configured === "function" ? await configured(projectId, removeOptions) : configured;
      },
    },
    agents: {
      ref(agentId) {
        assertActive();
        calls.ref.push({ agentId, remote: true });
        return {
          async update(patch, updateOptions) {
            assertActive();
            calls.update.push({ agentId, patch, options: updateOptions, remote: true });
            if (updateError) throw updateError;
          },
        };
      },
    },
    hosts: {},
    async dispose() {
      calls.remoteDispose += 1;
    },
  };
  const localApi = {
    projects: {
      async remove(projectId, removeOptions) {
        assertActive();
        calls.remove.push({ projectId, options: removeOptions });
        if (removeError) throw removeError;
        return typeof removeResult === "function" ? await removeResult(projectId, removeOptions) : removeResult;
      },
    },
    agents: {
      ref(agentId) {
        assertActive();
        calls.ref.push({ agentId });
        return {
          async update(patch, updateOptions) {
            assertActive();
            calls.update.push({ agentId, patch, options: updateOptions });
            if (updateDeferred) {
              updateStarted();
              await new Promise((resolve) => { releaseUpdate = resolve; });
              assertActive();
            }
            if (updateError) throw updateError;
          },
        };
      },
    },
    hosts: {
      async client(serverId) {
        assertActive();
        calls.client.push(serverId);
        if (clientError) throw clientError;
        return remoteApi;
      },
    },
    async dispose() {
      calls.localDispose += 1;
    },
  };
  const paseo = new Proxy(localApi, {
    get(target, property, receiver) {
      if (scope.disposed) {
        scope.lateAccesses += 1;
        throw new Error(CALL_SCOPE_ENDED);
      }
      if (typeof property === "string") scope.rootAccesses += 1;
      return Reflect.get(target, property, receiver);
    },
  });
  return {
    paseo,
    calls,
    scope,
    remoteApi,
    disposeScope() { scope.disposed = true; },
    releaseUpdate: () => releaseUpdate?.(),
    updateStarted: updateStartedPromise,
  };
}

function assertRemovalCode(error, code) {
  assert.equal(removalErrorCodeOf(error), code, `expected ${code}, got ${String(error?.message ?? error)}`);
  assert.match(String(error?.message ?? ""), new RegExp(`^\\[${code}\\] `));
}

async function waitFor(predicate, message) {
  for (let i = 0; i < 200; i += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail(message);
}

// ---------------------------------------------------------------------------
// S-B6: explicit owner-only RPC permissions on the public 0.23.0 contracts.
// ---------------------------------------------------------------------------

test("R222 S-B6: both RPC contracts explicitly declare permissions [daemon.manage]", () => {
  assert.equal(removeProjectRpc.name, "remote-workspaces-sidebar.remove-project");
  assert.equal(renameSessionRpc.name, "remote-workspaces-sidebar.rename-session");
  assert.deepEqual(removeProjectRpc.permissions, ["daemon.manage"]);
  assert.deepEqual(renameSessionRpc.permissions, ["daemon.manage"]);
  for (const contract of [removeProjectRpc, renameSessionRpc]) {
    assert.equal(Object.prototype.hasOwnProperty.call(contract, "permissions"), true, `${contract.name} owns a permissions field`);
    assert.ok(Array.isArray(contract.permissions) && contract.permissions.every((value) => typeof value === "string"));
  }
});

test("R222 S-B6: contribute registers exactly the two named handlers and returns its cleanup", () => {
  const { handlers, cleanup } = captureContribution();
  assert.equal(typeof cleanup, "function");
  assert.deepEqual([...handlers.keys()].sort(), [removeProjectRpc.name, renameSessionRpc.name].sort());
  for (const handler of handlers.values()) assert.equal(typeof handler, "function");
  cleanup();
});

// ---------------------------------------------------------------------------
// S-B8 remove-project — context.paseo.projects.remove / hosts.client relay.
// ---------------------------------------------------------------------------

test("R222 remove-project: local target uses current caller-scoped context.paseo.projects.remove and returns its archived ids", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(removeProjectRpc.name);
  const double = createPaseoDouble({ removeResult: { status: "removed", removedWorkspaceIds: ["ws_a", "ws_b"] } });
  const result = await handler(
    { serverId: `  ${LOCAL_ID}  `, projectId: "  proj_local  " },
    { paseo: double.paseo, account: {}, origin: {} },
  );
  assert.deepEqual(result, { removedWorkspaceIds: ["ws_a", "ws_b"] });
  assert.equal(double.calls.remove.length, 1);
  assert.equal(double.calls.remove[0].projectId, "proj_local");
  assert.equal(double.calls.remove[0].options?.force, false);
  assert.ok(double.calls.remove[0].options.timeoutMs > 0 && double.calls.remove[0].options.timeoutMs <= REMOVE_RPC_TIMEOUT_MS);
  assert.equal(double.calls.client.length, 0, "local removal never opens a routed child client");
  double.disposeScope();
  assert.equal(double.scope.lateAccesses, 0, "nothing may touch context.paseo after the handler returned");
});

test("R222 remove-project: blank/whitespace target ids are rejected before any Paseo call", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(removeProjectRpc.name);
  for (const input of [
    { serverId: "   ", projectId: "proj_1" },
    { serverId: LOCAL_ID, projectId: "   " },
    { serverId: "\t", projectId: "\n" },
    { serverId: "", projectId: "proj_1" },
    { serverId: LOCAL_ID, projectId: "" },
  ]) {
    const double = createPaseoDouble();
    await assert.rejects(
      () => handler(input, { paseo: double.paseo, account: {}, origin: {} }),
      (error) => {
        assertRemovalCode(error, "RWS_INVALID_INPUT");
        assert.match(error.message, /缺少目标主机 ID 或项目 ID/);
        return true;
      },
    );
    assert.equal(double.calls.remove.length, 0);
    assert.equal(double.calls.client.length, 0);
    double.disposeScope();
    assert.equal(double.scope.lateAccesses, 0);
  }
});

test("R222 remove-project: public blocked warnings (running agents/plugin checks) surface as a recoverable sanitized response with explicit force:false", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(removeProjectRpc.name);
  const blocked = [
    { workspaceId: "ws_1", warnings: [{ code: "agents.running", message: "1 agent is still running and will be stopped." }] },
    { workspaceId: "ws_2", warnings: [{ message: "Uncommitted changes in worktree", plugin: { id: "git-guard", name: "Git Guard" } }] },
  ];
  const double = createPaseoDouble({
    removeResult: { status: "blocked", blocked, removedWorkspaceIds: ["ws_partial"] },
  });
  const result = await handler(
    { serverId: LOCAL_ID, projectId: "proj_blocked" },
    { paseo: double.paseo, account: {}, origin: {} },
  );
  assert.equal(result.ok, false);
  assert.equal(result.status, "blocked");
  assert.equal(result.code, "RWS_PROJECT_REMOVE_BLOCKED");
  assert.equal(result.warnings.length, 2);
  assert.match(result.warnings[0].message, /1 agent is still running and will be stopped\./);
  assert.equal(result.warnings[1].message, "Uncommitted changes in worktree");
  assert.equal(result.warnings[1].pluginName, "Git Guard");
  assert.doesNotMatch(JSON.stringify(result), /ws_partial/, "a blocked result is not a success payload");
  assert.equal(double.calls.remove.length, 1);
  assert.equal(double.calls.remove[0].options?.force, false, "the handler never auto-forces; the user must explicitly confirm force:true");
  assert.equal(summarizeBlockedRemoval([
    { workspaceId: "ws_1", warnings: [{ message: "dirty worktree", plugin: { id: "git-guard", name: "Git Guard" } }] },
  ]), "目标主机阻止了项目移除：Git Guard: dirty worktree");
  assert.equal(summarizeBlockedRemoval([]), "目标主机阻止了项目移除。");
});

test("R222 remove-project: explicit target rejection propagates a sanitized business message without raw stack", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(removeProjectRpc.name);
  const hostError = new Error("Failed to remove project: workspace lock is busy");
  hostError.stack = "Error: Failed to remove project: workspace lock is busy\n    at secret-internal-stack (C:\\private\\internal.js:1:1)";
  const double = createPaseoDouble({ removeError: hostError });
  await assert.rejects(
    () => handler({ serverId: LOCAL_ID, projectId: "proj_reject" }, { paseo: double.paseo, account: {}, origin: {} }),
    (error) => {
      assertRemovalCode(error, "RWS_TARGET_REJECTED");
      assert.match(error.message, /workspace lock is busy/);
      assert.doesNotMatch(error.message, /secret-internal-stack|internal\.js/);
      return true;
    },
  );
  assert.equal(double.calls.remove.length, 1, "business rejection is final: called once, never retried");
});

test("R222 remove-project: public request timeout returns structured unknown-outcome timeout inside the host 30s RPC cap", async () => {
  assert.equal(REMOVE_RPC_TIMEOUT_MS, 27_000);
  assert.ok(REMOVE_RPC_TIMEOUT_MS < 30_000, "timeout must fire before the host's 30s Plugin RPC cap");
  const { handlers } = captureContribution();
  const handler = handlers.get(removeProjectRpc.name);
  const timeout = Object.assign(new Error(`No response to project.remove.request after ${REMOVE_RPC_TIMEOUT_MS}ms`), {
    name: "DaemonConnectionError",
    code: "DAEMON_REQUEST_TIMEOUT",
  });
  const double = createPaseoDouble({ removeError: timeout });
  await assert.rejects(
    () => handler({ serverId: LOCAL_ID, projectId: "proj_slow" }, { paseo: double.paseo, account: {}, origin: {} }),
    (error) => {
      assertRemovalCode(error, "RWS_RESPONSE_TIMEOUT");
      assert.match(error.message, /结果未知/);
      assert.match(error.message, /未自动重发/);
      assert.doesNotMatch(error.message, /No response to project\.remove\.request/);
      return true;
    },
  );
  assert.equal(double.calls.remove.length, 1, "timeout is never resent");
  assert.equal(double.calls.remove[0].projectId, "proj_slow");
  assert.equal(double.calls.remove[0].options?.force, false);
  assert.ok(double.calls.remove[0].options.timeoutMs > 0 && double.calls.remove[0].options.timeoutMs <= REMOVE_RPC_TIMEOUT_MS);
});

test("R222 remove-project: transport interruption inside the public call is an unknown outcome, not a failover-eligible pre-send error", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(removeProjectRpc.name);
  for (const transportError of [
    Object.assign(new Error("Transport not connected"), { name: "DaemonConnectionError", code: "DAEMON_CONNECTION_LOST" }),
    Object.assign(new Error("Connection lost while waiting for project.remove.response"), { code: "DAEMON_CONNECTION_LOST" }),
    new Error("Paseo API is disposed"),
  ]) {
    const double = createPaseoDouble({ removeError: transportError });
    await assert.rejects(
      () => handler({ serverId: LOCAL_ID, projectId: "proj_drop" }, { paseo: double.paseo, account: {}, origin: {} }),
      (error) => {
        assertRemovalCode(error, "RWS_RESPONSE_TIMEOUT");
        assert.match(error.message, /可能已发出|结果未知/);
        assert.match(error.message, /未自动重发/);
        return true;
      },
    );
    assert.equal(double.calls.remove.length, 1, "the public API cannot prove the request was unsent; never fail over/resend");
  }
});

test("R222 remove-project: relay host resolves another daemon through public hosts.client(serverId), removes on that target API, and disposes the child", async () => {
  const { handlers } = captureContribution(LOCAL_ID);
  const handler = handlers.get(removeProjectRpc.name);
  const double = createPaseoDouble({ remoteRemoveResult: { status: "removed", removedWorkspaceIds: ["ws_remote_1"] } });
  const result = await handler(
    { serverId: "srv_target", projectId: "proj_remote" },
    { paseo: double.paseo, account: {}, origin: {} },
  );
  assert.deepEqual(result, { removedWorkspaceIds: ["ws_remote_1"] });
  assert.deepEqual(double.calls.client, ["srv_target"]);
  assert.equal(double.calls.remove.length, 1);
  assert.equal(double.calls.remove[0].projectId, "proj_remote");
  assert.equal(double.calls.remove[0].remote, true);
  assert.equal(double.calls.remove[0].options?.force, false);
  assert.ok(double.calls.remove[0].options.timeoutMs > 0 && double.calls.remove[0].options.timeoutMs <= REMOVE_RPC_TIMEOUT_MS);
  assert.equal(double.calls.remoteDispose, 1, "routed child API is disposed before return");
  assert.equal(double.calls.localDispose, 0, "the caller-scoped parent is owned by the host, not disposed here");
  double.disposeScope();
  assert.equal(double.scope.lateAccesses, 0);
});

test("R222 remove-project: unavailable routed target is RWS_ROUTE_UNAVAILABLE (pre-send, relay may fail over) and leaks no raw host error", async () => {
  const { handlers } = captureContribution(LOCAL_ID);
  const handler = handlers.get(removeProjectRpc.name);
  for (const clientError of [
    Object.assign(new Error("Host srv_target is offline"), { code: "host_offline" }),
    Object.assign(new Error("Unknown host srv_target"), { code: "host_unknown" }),
    Object.assign(new Error("Host transport failed"), { code: "host_offline" }),
  ]) {
    const double = createPaseoDouble({ clientError });
    await assert.rejects(
      () => handler({ serverId: "srv_target", projectId: "proj_remote" }, { paseo: double.paseo, account: {}, origin: {} }),
      (error) => {
        assertRemovalCode(error, "RWS_ROUTE_UNAVAILABLE");
        assert.match(error.message, /无法路由到目标主机 srv_target/);
        assert.doesNotMatch(error.message, /Host transport failed|Unknown host/);
        return true;
      },
    );
    assert.deepEqual(double.calls.client, ["srv_target"]);
    assert.equal(double.calls.remove.length, 0, "acquisition failed before any project.remove was sent");
    assert.equal(double.calls.remoteDispose, 0);
  }
});

test("R222 remove-project: remote routed remove timeout/business rejection stays final; pre-send host_offline from routed API is route unavailable; child always disposed", async () => {
  const { handlers } = captureContribution(LOCAL_ID);
  const handler = handlers.get(removeProjectRpc.name);
  const timeout = Object.assign(new Error("No response to project.remove.request after 27000ms"), { code: "DAEMON_REQUEST_TIMEOUT" });
  const timeoutDouble = createPaseoDouble({ remoteRemoveError: timeout });
  await assert.rejects(
    () => handler({ serverId: "srv_target", projectId: "proj_remote" }, { paseo: timeoutDouble.paseo, account: {}, origin: {} }),
    (error) => {
      assertRemovalCode(error, "RWS_RESPONSE_TIMEOUT");
      assert.match(error.message, /结果未知/);
      return true;
    },
  );
  assert.equal(timeoutDouble.calls.remove.length, 1);
  assert.equal(timeoutDouble.calls.remoteDispose, 1, "timeout still releases the routed child API");

  const rejectDouble = createPaseoDouble({ remoteRemoveError: new Error("Project removal rejected by target") });
  await assert.rejects(
    () => handler({ serverId: "srv_target", projectId: "proj_remote" }, { paseo: rejectDouble.paseo, account: {}, origin: {} }),
    (error) => {
      assertRemovalCode(error, "RWS_TARGET_REJECTED");
      assert.match(error.message, /Project removal rejected by target/);
      return true;
    },
  );
  assert.equal(rejectDouble.calls.remove.length, 1);
  assert.equal(rejectDouble.calls.remoteDispose, 1);

  const preSend = Object.assign(new Error("Host srv_target is offline"), { code: "host_offline" });
  const preSendDouble = createPaseoDouble({ remoteRemoveError: preSend });
  await assert.rejects(
    () => handler({ serverId: "srv_target", projectId: "proj_remote" }, { paseo: preSendDouble.paseo, account: {}, origin: {} }),
    (error) => {
      assertRemovalCode(error, "RWS_ROUTE_UNAVAILABLE");
      return true;
    },
  );
  assert.equal(preSendDouble.calls.remove.length, 1);
  assert.equal(preSendDouble.calls.remoteDispose, 1);
});

// ---------------------------------------------------------------------------
// R222-R1 M01/O01 — recoverable blocked warnings + explicit force + redaction.
// ---------------------------------------------------------------------------

test("R222-R1 M01/O01: blocked removal returns structured sanitized warnings with force:false, and force:true is forwarded only after explicit confirmation", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(removeProjectRpc.name);
  const blocked = [
    {
      workspaceId: "ws_running",
      warnings: [{ code: "agents.running", message: "仍有 2 个代理正在运行，强制移除会中断它们。" }],
    },
    {
      workspaceId: "ws_dirty",
      warnings: [
        { code: "fs.eacces", message: "EACCES: permission denied, open 'C:\\Users\\bob smith\\My Docs\\secret.txt'" },
        {
          code: "plugin.custom",
          message:
            "custom failure at 'C:\\Program Files (x86)\\Secret App\\bin\\run.exe'\n    at Object.secret (C:\\Users\\bob smith\\My Docs\\stack.js:1:1)",
          plugin: { id: "git-guard", name: "Git Guard" },
        },
        { code: "auth", message: "PGPASSWORD=syntheticPGPASS123 rejected for bob@example.com" },
      ],
    },
  ];
  const removed = { status: "removed", removedWorkspaceIds: ["ws_running", "ws_dirty"] };
  const double = createPaseoDouble({
    removeResult: (_projectId, options) =>
      options?.force === true ? removed : { status: "blocked", blocked, removedWorkspaceIds: [] },
  });

  const result = await handler(
    { serverId: LOCAL_ID, projectId: "  proj_warn  ", force: false },
    { paseo: double.paseo, account: {}, origin: {} },
  );
  assert.equal(result.ok, false, "blocked is a structured non-success result, not an exception dead end");
  assert.equal(result.status, "blocked");
  assert.equal(result.code, "RWS_PROJECT_REMOVE_BLOCKED");
  assert.match(result.message, /阻止/);
  assert.equal(Array.isArray(result.warnings), true);
  assert.deepEqual(result.warnings.map((warning) => warning.workspaceId), [
    "ws_running",
    "ws_dirty",
    "ws_dirty",
    "ws_dirty",
  ]);
  assert.equal(result.warnings[0].message, "仍有 2 个代理正在运行，强制移除会中断它们。");
  assert.equal(result.warnings[0].code, "agents.running");
  assert.equal(result.warnings[2].pluginName, "Git Guard");
  const serialized = JSON.stringify(result);
  for (const forbidden of [
    "bob smith",
    "My Docs",
    "secret.txt",
    "Program Files",
    "x86",
    "Secret App",
    "run.exe",
    "stack.js",
    "at Object.secret",
    "syntheticPGPASS123",
    "bob@example.com",
  ]) {
    assert.equal(serialized.includes(forbidden), false, `blocked warning leaked ${forbidden}: ${serialized}`);
  }
  assert.ok(serialized.includes("[路径已隐藏]"), `private paths are replaced before returning: ${serialized}`);
  assert.ok(serialized.includes("[redacted]"), `credentials are replaced before returning: ${serialized}`);
  assert.ok(serialized.includes("[邮箱已隐藏]"), `emails are replaced before returning: ${serialized}`);
  assert.equal(double.calls.remove.length, 1);
  assert.equal(double.calls.remove[0].projectId, "proj_warn");
  assert.equal(double.calls.remove[0].options?.force, false, "default/first removal must pass force:false");
  assert.ok(double.calls.remove[0].options.timeoutMs > 0 && double.calls.remove[0].options.timeoutMs <= REMOVE_RPC_TIMEOUT_MS);

  const forced = await handler(
    { serverId: LOCAL_ID, projectId: "proj_warn", force: true },
    { paseo: double.paseo, account: {}, origin: {} },
  );
  assert.deepEqual(forced, { removedWorkspaceIds: ["ws_running", "ws_dirty"] });
  assert.equal(double.calls.remove.length, 2);
  assert.equal(double.calls.remove[1].options?.force, true, "force:true reaches projects.remove only on explicit request");
  assert.ok(double.calls.remove[1].options.timeoutMs > 0 && double.calls.remove[1].options.timeoutMs <= REMOVE_RPC_TIMEOUT_MS);
});

test("R222-R1 M01: force:true that is still blocked/non-removed is an explicit terminal failure (no recoverable dead end)", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(removeProjectRpc.name);
  const alwaysBlocked = {
    status: "blocked",
    blocked: [{ workspaceId: "ws_dirty", warnings: [{ message: "dirty worktree" }] }],
    removedWorkspaceIds: [],
  };
  const double = createPaseoDouble({ removeResult: alwaysBlocked });
  await assert.rejects(
    () => handler({ serverId: LOCAL_ID, projectId: "proj_force_blocked", force: true }, { paseo: double.paseo, account: {}, origin: {} }),
    (error) => {
      assertRemovalCode(error, "RWS_TARGET_REJECTED");
      assert.match(error.message, /强制移除仍被|强制移除.*阻止/);
      assert.doesNotMatch(error.message, /dirty worktree/, "terminal forced failure does not masquerade as a recoverable blocked response");
      return true;
    },
  );
  assert.equal(double.calls.remove.length, 1);
  assert.equal(double.calls.remove[0].options?.force, true, "the forced attempt was actually sent with force:true");
  assert.equal(double.calls.remove[0].options?.timeoutMs > 0, true);
});

// ---------------------------------------------------------------------------
// R222-R1 O02 — empty success, unknown-status fail-closed, real SDK error shape.
// ---------------------------------------------------------------------------

test("R222-R1 O02: an empty project removal succeeds with removedWorkspaceIds:[] and still sends explicit force:false", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(removeProjectRpc.name);
  const double = createPaseoDouble({ removeResult: { status: "removed", removedWorkspaceIds: [] } });
  const result = await handler(
    { serverId: LOCAL_ID, projectId: "proj_empty" },
    { paseo: double.paseo, account: {}, origin: {} },
  );
  assert.deepEqual(result, { removedWorkspaceIds: [] });
  assert.equal(double.calls.remove.length, 1);
  assert.equal(double.calls.remove[0].options?.force, false);
});

test("R222-R1 O02: a non-removed/non-blocked status from the public API fails closed as RWS_TARGET_REJECTED", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(removeProjectRpc.name);
  for (const weird of [
    { status: "partial", removedWorkspaceIds: ["ws_evil"] },
    { status: "queued", removedWorkspaceIds: [] },
    { removedWorkspaceIds: ["ws_no_status"] },
    null,
  ]) {
    const double = createPaseoDouble({ removeResult: weird });
    await assert.rejects(
      () => handler({ serverId: LOCAL_ID, projectId: "proj_weird" }, { paseo: double.paseo, account: {}, origin: {} }),
      (error) => {
        assertRemovalCode(error, "RWS_TARGET_REJECTED");
        assert.match(error.message, /无法识别|拒绝/);
        return true;
      },
    );
    assert.equal(double.calls.remove.length, 1);
    assert.equal(double.calls.remove[0].options?.force, false);
  }
});

test("R222-R1 O02: real SDK-shaped DaemonRpcError and nested timeout/connection error chains classify correctly", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(removeProjectRpc.name);
  const rpcRejected = new DaemonRpcError({
    requestId: "req-1",
    error: "Project removal rejected: workspace is locked",
    requestType: "project.remove.request",
    code: "workspace_manage_denied",
    serverId: LOCAL_ID,
  });
  const rejectedDouble = createPaseoDouble({ removeError: rpcRejected });
  await assert.rejects(
    () => handler({ serverId: LOCAL_ID, projectId: "proj_rpc" }, { paseo: rejectedDouble.paseo, account: {}, origin: {} }),
    (error) => {
      assertRemovalCode(error, "RWS_TARGET_REJECTED");
      assert.match(error.message, /workspace is locked/);
      assert.doesNotMatch(error.message, /requestType|workspace_manage_denied/);
      return true;
    },
  );
  assert.equal(rejectedDouble.calls.remove[0].options?.force, false);

  const timeoutLeaf = Object.assign(new Error("No response to project.remove.request after 27000ms"), {
    name: "DaemonConnectionError",
    code: "DAEMON_REQUEST_TIMEOUT",
  });
  const timeoutWrapped = new Error("request wrapper failed", { cause: timeoutLeaf });
  const timeoutDouble = createPaseoDouble({ removeError: timeoutWrapped });
  await assert.rejects(
    () => handler({ serverId: LOCAL_ID, projectId: "proj_timeout_chain" }, { paseo: timeoutDouble.paseo, account: {}, origin: {} }),
    (error) => {
      assertRemovalCode(error, "RWS_RESPONSE_TIMEOUT");
      assert.match(error.message, /结果未知/);
      assert.doesNotMatch(error.message, /No response to project\.remove\.request/);
      return true;
    },
  );
  assert.equal(timeoutDouble.calls.remove.length, 1);
  assert.equal(timeoutDouble.calls.remove[0].options?.force, false);

  const lostLeaf = Object.assign(new Error("Connection lost"), {
    name: "DaemonConnectionError",
    code: "DAEMON_CONNECTION_LOST",
  });
  const lostWrapped = new Error("project.remove.request failed", { cause: lostLeaf });
  const lostDouble = createPaseoDouble({ removeError: lostWrapped });
  await assert.rejects(
    () => handler({ serverId: LOCAL_ID, projectId: "proj_lost_chain" }, { paseo: lostDouble.paseo, account: {}, origin: {} }),
    (error) => {
      assertRemovalCode(error, "RWS_RESPONSE_TIMEOUT");
      assert.match(error.message, /结果未知/);
      return true;
    },
  );
  assert.equal(lostDouble.calls.remove.length, 1);
  assert.equal(lostDouble.calls.remove[0].options?.force, false);
});

// ---------------------------------------------------------------------------
// R222-R1 M02 — one absolute deadline covering hosts.client + projects.remove.
// Timers use a scaled test override; production default is asserted as 27_000ms.
// ---------------------------------------------------------------------------

test("R222-R1 M02: hosts.client acquisition alone is bounded by the absolute deadline; late rejection is swallowed and projects.remove is never called", async () => {
  assert.equal(REMOVE_RPC_TIMEOUT_MS, 27_000);
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    let clientCalls = 0;
    let removeCalls = 0;
    const paseo = {
      projects: {
        async remove() {
          removeCalls += 1;
          throw new Error("projects.remove must not be called after the deadline");
        },
      },
      agents: { ref() { throw new Error("unused"); } },
      hosts: {
        client(serverId) {
          clientCalls += 1;
          assert.equal(serverId, "srv_target");
          return new Promise((_resolve, reject) => {
            setTimeout(() => reject(new Error("late hosts.client rejection")), 240);
          });
        },
      },
    };
    const startedAt = Date.now();
    await assert.rejects(
      () =>
        removeProjectWithPaseo(paseo, {
          serverId: "srv_target",
          projectId: "proj_route_slow",
          localServerId: LOCAL_ID,
          timeoutMs: 120,
        }),
      (error) => {
        assertRemovalCode(error, "RWS_RESPONSE_TIMEOUT");
        assert.match(error.message, /结果未知/);
        assert.match(error.message, /未自动重发/);
        return true;
      },
    );
    const elapsedMs = Date.now() - startedAt;
    assert.ok(elapsedMs >= 90, `timeout must not fire before the requested budget (${elapsedMs}ms)`);
    assert.ok(elapsedMs < 210, `slow hosts.client must not extend the absolute deadline (${elapsedMs}ms)`);
    await new Promise((resolve) => setTimeout(resolve, 190));
    assert.equal(clientCalls, 1, "hosts.client is attempted once");
    assert.equal(removeCalls, 0, "a late hosts.client resolution/rejection must never trigger projects.remove after timeout");
    assert.deepEqual(unhandled, [], "late rejection is converted into a handled promise; no unhandledRejection");
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("R222-R1 M02/O02: delayed hosts.client + delayed projects.remove share one absolute deadline, return RWS_RESPONSE_TIMEOUT, never resend and never leak unhandledRejection", async () => {
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    let clientCalls = 0;
    let removeCalls = 0;
    let childDisposed = 0;
    const remoteApi = {
      projects: {
        remove(projectId, options) {
          removeCalls += 1;
          assert.equal(projectId, "proj_combined_slow");
          assert.equal(options?.force, false);
          return new Promise((_resolve, reject) => {
            setTimeout(() => reject(new Error("late projects.remove rejection")), 260);
          });
        },
      },
      agents: { ref() { throw new Error("unused"); } },
      hosts: {},
      async dispose() {
        childDisposed += 1;
      },
    };
    const paseo = {
      projects: { async remove() { throw new Error("local remove must not be used for a routed target"); } },
      agents: { ref() { throw new Error("unused"); } },
      hosts: {
        client(serverId) {
          clientCalls += 1;
          assert.equal(serverId, "srv_target");
          return new Promise((resolve) => setTimeout(() => resolve(remoteApi), 45));
        },
      },
    };
    const startedAt = Date.now();
    await assert.rejects(
      () =>
        removeProjectWithPaseo(paseo, {
          serverId: "srv_target",
          projectId: "proj_combined_slow",
          localServerId: LOCAL_ID,
          timeoutMs: 120,
        }),
      (error) => {
        assertRemovalCode(error, "RWS_RESPONSE_TIMEOUT");
        assert.match(error.message, /结果未知/);
        assert.match(error.message, /未自动重发/);
        return true;
      },
    );
    const elapsedMs = Date.now() - startedAt;
    assert.ok(elapsedMs >= 90, `combined deadline must respect the single absolute budget (${elapsedMs}ms)`);
    assert.ok(elapsedMs < 210, `45ms route acquisition + pending remove must still stop at the absolute deadline, not 45ms+120ms (${elapsedMs}ms)`);
    assert.equal(clientCalls, 1);
    assert.equal(removeCalls, 1, "the forced/remove call is made once and never resent");
    await new Promise((resolve) => setTimeout(resolve, 220));
    assert.equal(removeCalls, 1, "late projects.remove rejection must not trigger another call");
    assert.equal(childDisposed, 1, "an acquired routed child API is released once inside the handler");
    assert.deepEqual(unhandled, [], "late projects.remove rejection is swallowed; no unhandledRejection");
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("R222-R2 M02: wall clock past the deadline while hosts.client resolves in a microtask releases the child, throws RWS_RESPONSE_TIMEOUT and never dispatches projects.remove", async () => {
  let clientCalls = 0;
  let removeCalls = 0;
  let disposed = 0;
  const remoteApi = {
    projects: {
      remove() {
        removeCalls += 1;
        return Promise.resolve({ status: "removed", removedWorkspaceIds: ["must_not_be_removed"] });
      },
    },
    agents: { ref() { throw new Error("unused"); } },
    hosts: {},
    dispose() {
      disposed += 1;
    },
  };
  const paseo = {
    projects: { async remove() { throw new Error("local remove must not be used for a routed target"); } },
    agents: { ref() { throw new Error("unused"); } },
    hosts: {
      client(serverId) {
        clientCalls += 1;
        assert.equal(serverId, "srv_target");
        // Simulate route/connect work that crosses the wall-clock deadline
        // synchronously. Promise.resolve's continuation runs as a microtask,
        // before the already-due timer macrotask can set `settled`.
        const spinUntil = Date.now() + 175;
        while (Date.now() < spinUntil) {
          // busy wait: deliberately blocks the event loop past the 120ms budget
        }
        return Promise.resolve(remoteApi);
      },
    },
  };
  const startedAt = Date.now();
  await assert.rejects(
    () =>
      removeProjectWithPaseo(paseo, {
        serverId: "srv_target",
        projectId: "proj_microtask_past_deadline",
        localServerId: LOCAL_ID,
        timeoutMs: 120,
      }),
    (error) => {
      assertRemovalCode(error, "RWS_RESPONSE_TIMEOUT");
      assert.match(error.message, /结果未知/);
      assert.match(error.message, /未自动重发/);
      return true;
    },
  );
  const elapsedMs = Date.now() - startedAt;
  assert.ok(elapsedMs >= 120, `test must actually cross the 120ms wall-clock budget (${elapsedMs}ms)`);
  assert.equal(clientCalls, 1);
  assert.equal(removeCalls, 0, "an already-exhausted deadline must never be revived to 1ms and dispatched");
  assert.equal(disposed, 1, "the acquired routed child API is released immediately before failing closed");
});

test("R222-R2 M02: a hosts.client resolution arriving after the timeout has settled is disposed once and never invokes projects.remove", async () => {
  let resolveClient;
  let removeCalls = 0;
  let disposed = 0;
  const remoteApi = {
    projects: {
      remove() {
        removeCalls += 1;
        return Promise.resolve({ status: "removed", removedWorkspaceIds: ["must_not_be_removed"] });
      },
    },
    agents: { ref() { throw new Error("unused"); } },
    hosts: {},
    dispose() {
      disposed += 1;
    },
  };
  const paseo = {
    projects: { async remove() { throw new Error("local remove must not be used for a routed target"); } },
    agents: { ref() { throw new Error("unused"); } },
    hosts: {
      client() {
        return new Promise((resolve) => {
          resolveClient = resolve;
        });
      },
    },
  };
  await assert.rejects(
    () =>
      removeProjectWithPaseo(paseo, {
        serverId: "srv_target",
        projectId: "proj_late_child_resolution",
        localServerId: LOCAL_ID,
        timeoutMs: 50,
      }),
    (error) => {
      assertRemovalCode(error, "RWS_RESPONSE_TIMEOUT");
      return true;
    },
  );
  assert.equal(typeof resolveClient, "function", "hosts.client was invoked and is still pending when the deadline fires");
  assert.equal(removeCalls, 0);
  assert.equal(disposed, 0, "no child exists yet when the handler returns");
  resolveClient(remoteApi);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(removeCalls, 0, "a late resolved child is never used to dispatch projects.remove");
  assert.equal(disposed, 1, "the late acquired routed child is released exactly once");
});

// ---------------------------------------------------------------------------
// S-B8 rename-session — context.paseo.agents.ref(agentId).update({ title }).
// ---------------------------------------------------------------------------

test("R222 rename-session: public agents.ref(agentId).update({title}) accepts ASCII quotes, Chinese quotes, line breaks, control bytes and Windows metacharacters verbatim", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(renameSessionRpc.name);
  const titles = [
    '发布 "旗舰" 版本',
    '发布 “旗舰” 版本',
    "第一行\n第二行",
    "第一行\r\n第二行\t结束",
    "a\u0000b",
    "A & calc.exe | whoami 100% %PATH% ^ < > `$(touch nope)`",
    "-LeadingDash",
    "--name=evil",
  ];
  for (const title of titles) {
    const double = createPaseoDouble();
    const result = await handler({ agentId: ID, title: `  ${title}  ` }, { paseo: double.paseo, account: {}, origin: {} });
    assert.deepEqual(result, { ok: true, code: "renamed", message: "会话名称已更新。" });
    assert.deepEqual(double.calls.ref, [{ agentId: ID }]);
    assert.deepEqual(double.calls.update, [
      { agentId: ID, patch: { title }, options: { timeoutMs: SESSION_RENAME_TIMEOUT_MS } },
    ]);
    double.disposeScope();
    assert.equal(double.scope.lateAccesses, 0);
  }
});

test("R222 rename-session: handler awaits the public update before returning and retains no caller-scoped API across invocations", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(renameSessionRpc.name);
  const first = createPaseoDouble({ updateDeferred: true });
  let settled = false;
  const pending = handler({ agentId: ID, title: "第一轮" }, { paseo: first.paseo, account: {}, origin: {} }).then((value) => {
    settled = true;
    return value;
  });
  await first.updateStarted;
  assert.equal(settled, false, "handler must await agents.ref().update before resolving");
  first.releaseUpdate();
  const firstResult = await pending;
  assert.deepEqual(firstResult, { ok: true, code: "renamed", message: "会话名称已更新。" });
  assert.equal(first.calls.update.length, 1);
  first.disposeScope();
  const firstAccesses = first.scope.rootAccesses;
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(first.scope.rootAccesses, firstAccesses, "completed first call leaves no late context.paseo access");
  assert.equal(first.scope.lateAccesses, 0);

  const second = createPaseoDouble();
  const secondResult = await handler({ agentId: ID, title: "第二轮" }, { paseo: second.paseo, account: {}, origin: {} });
  assert.deepEqual(secondResult, { ok: true, code: "renamed", message: "会话名称已更新。" });
  assert.deepEqual(second.calls.update, [
    { agentId: ID, patch: { title: "第二轮" }, options: { timeoutMs: SESSION_RENAME_TIMEOUT_MS } },
  ]);
  second.disposeScope();
  const accessesAfterReturn = second.scope.rootAccesses;
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(second.scope.rootAccesses, accessesAfterReturn, "no scheduled callback touches context.paseo after return");
  assert.equal(second.scope.lateAccesses, 0);
});

test("R222 rename-session: invalid agent id, blank title, overlong title and non-string title never call agents.ref/update", async () => {
  assert.equal(SESSION_RENAME_TIMEOUT_MS, 12_000);
  const { handlers } = captureContribution();
  const handler = handlers.get(renameSessionRpc.name);
  const cases = [
    [{ agentId: "--name=x", title: "新名" }, "invalid_agent"],
    [{ agentId: "123e4567-e89b-42d3-a456-42661417400Z", title: "新名" }, "invalid_agent"],
    [{ agentId: "123e4567-e89b-42d3-a456-426614174000 --name=x", title: "新名" }, "invalid_agent"],
    [{ agentId: ID, title: "   \n\t " }, "invalid_title"],
    [{ agentId: ID, title: "x".repeat(201) }, "title_too_long"],
    [{ agentId: ID, title: undefined }, "invalid_title"],
    [{ agentId: ID, title: 42 }, "invalid_title"],
  ];
  for (const [input, expectedCode] of cases) {
    const double = createPaseoDouble();
    const result = await handler(input, { paseo: double.paseo, account: {}, origin: {} });
    assert.equal(result.ok, false);
    assert.equal(result.code, expectedCode);
    assert.equal(result.outcomeUnknown, undefined);
    assert.equal(double.calls.ref.length, 0, `invalid input ${JSON.stringify(input)} must not dereference an agent`);
    assert.equal(double.calls.update.length, 0);
    double.disposeScope();
    assert.equal(double.scope.lateAccesses, 0);
  }
});

test("R222 rename-session: public API timeout is outcomeUnknown and never resent; defensive archived-prose/not-found/generic errors are fixed sanitized verdicts", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(renameSessionRpc.name);
  const timeout = Object.assign(new Error(`No response to update_agent_request after ${SESSION_RENAME_TIMEOUT_MS}ms`), {
    name: "DaemonConnectionError",
    code: "DAEMON_REQUEST_TIMEOUT",
  });
  const timeoutDouble = createPaseoDouble({ updateError: timeout });
  const timedOut = await handler({ agentId: ID, title: "新名" }, { paseo: timeoutDouble.paseo, account: {}, origin: {} });
  assert.deepEqual(timedOut, {
    ok: false,
    code: "timeout",
    message: "重命名请求超时，结果未知，未自动重发。请先查看会话标题是否已更新，再决定是否重试。",
    outcomeUnknown: true,
  });
  assert.equal(timeoutDouble.calls.update.length, 1, "timeout never automatically resends the update");

  // R222-S01: real Paseo 0.23.0 does not reject archived title updates (it
  // writes the title for live/stored records). This is a synthetic hostile
  // error used only to prove the defensive /archiv/ mapping is sanitized.
  const archivedDouble = createPaseoDouble({ updateError: new Error("Agent is archived at C:\\private\\secret") });
  const archived = await handler({ agentId: ID, title: "新名" }, { paseo: archivedDouble.paseo, account: {}, origin: {} });
  assert.deepEqual(archived, { ok: false, code: "archived", message: "该会话已归档，无法重命名。" });
  assert.doesNotMatch(archived.message, /private|secret/);

  for (const error of [
    new Error(`Agent not found: ${ID}`),
    new Error(`Agent ${ID} not found`),
    new Error("unknown agent in session registry"),
  ]) {
    const notFoundDouble = createPaseoDouble({ updateError: error });
    const notFound = await handler({ agentId: ID, title: "新名" }, { paseo: notFoundDouble.paseo, account: {}, origin: {} });
    assert.deepEqual(notFound, { ok: false, code: "not_found", message: "该会话不存在或已被删除，无法重命名。" });
  }

  for (const error of [
    new Error("password=topsecret exploded at C:\\private\\host.ts:1:1"),
    Object.assign(new Error("updateAgent rejected"), { code: "permission_denied" }),
  ]) {
    const failedDouble = createPaseoDouble({ updateError: error });
    const failed = await handler({ agentId: ID, title: "新名" }, { paseo: failedDouble.paseo, account: {}, origin: {} });
    assert.deepEqual(failed, { ok: false, code: "failed", message: "重命名失败，会话标题未确认更新。请稍后重试。" });
    assert.doesNotMatch(failed.message, /topsecret|private|host\.ts|permission_denied/);
    assert.equal(failed.outcomeUnknown, undefined);
  }
});

test("R222 rename-session: caller-scope/transport loss during update maps to unknown_outcome with outcomeUnknown and no resend", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(renameSessionRpc.name);
  for (const error of [
    Object.assign(new Error("Transport not connected"), { name: "DaemonConnectionError", code: "DAEMON_CONNECTION_LOST" }),
    Object.assign(new Error("Connection lost"), { name: "DaemonConnectionError", code: "DAEMON_CONNECTION_LOST" }),
    new Error(CALL_SCOPE_ENDED),
  ]) {
    const double = createPaseoDouble({ updateError: error });
    const result = await handler({ agentId: ID, title: "新名" }, { paseo: double.paseo, account: {}, origin: {} });
    assert.equal(result.ok, false);
    assert.equal(result.code, "unknown_outcome");
    assert.equal(result.outcomeUnknown, true);
    assert.match(result.message, /可能已发出|结果未知/);
    assert.match(result.message, /未自动重发/);
    assert.equal(double.calls.update.length, 1, "single attempt only; uncertainty is never resent");
  }
});

test("R222 rename-session: classifier never echoes raw host/API failure prose", () => {
  const rawMarker = "RAW_SECRET_MARKER_123";
  const verdict = classifyPublicRenameFailure(new Error(`${rawMarker} at C:\\private\\secret.txt:9:9`));
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, "failed");
  assert.doesNotMatch(verdict.message, new RegExp(rawMarker));
});
