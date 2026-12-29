// R222 Wave 2B — public Paseo 0.23.0 caller-scoped API migration tests.
// The doubles below implement only the public PluginHandlerContext.paseo surface
// the handlers consume (projects.remove, agents.ref().update, hosts.client),
// including caller-scope destruction after the handler returns.
import assert from "node:assert/strict";
import { test } from "node:test";
import contribute from "../index.server.ts";
import { removeProjectRpc, renameSessionRpc } from "../shared/contracts.ts";
import { removalErrorCodeOf } from "../shared/removal-errors.ts";
import {
  REMOVE_RPC_TIMEOUT_MS,
  SESSION_RENAME_TIMEOUT_MS,
  classifyPublicRenameFailure,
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
        return remoteRemoveResult ?? removeResult;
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
        return removeResult;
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
  assert.deepEqual(double.calls.remove, [
    { projectId: "proj_local", options: { timeoutMs: REMOVE_RPC_TIMEOUT_MS } },
  ]);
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

test("R222 remove-project: public blocked warnings (running agents/plugin checks) surface as RWS_TARGET_REJECTED, never forced", async () => {
  const { handlers } = captureContribution();
  const handler = handlers.get(removeProjectRpc.name);
  const blocked = [
    { workspaceId: "ws_1", warnings: [{ code: "agents.running", message: "1 agent is still running and will be stopped." }] },
    { workspaceId: "ws_2", warnings: [{ message: "Uncommitted changes in worktree", plugin: { id: "git-guard", name: "Git Guard" } }] },
  ];
  const double = createPaseoDouble({
    removeResult: { status: "blocked", blocked, removedWorkspaceIds: ["ws_partial"] },
  });
  await assert.rejects(
    () => handler({ serverId: LOCAL_ID, projectId: "proj_blocked" }, { paseo: double.paseo, account: {}, origin: {} }),
    (error) => {
      assertRemovalCode(error, "RWS_TARGET_REJECTED");
      assert.match(error.message, /1 agent is still running and will be stopped\./);
      assert.match(error.message, /另有 1 条警告/);
      assert.doesNotMatch(error.message, /ws_partial/, "a blocked result is a rejection, not a success payload");
      return true;
    },
  );
  assert.equal(double.calls.remove.length, 1);
  assert.equal(double.calls.remove[0].options?.force, undefined, "the handler must never bypass Paseo's warnings with force");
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
  assert.deepEqual(double.calls.remove, [{ projectId: "proj_slow", options: { timeoutMs: REMOVE_RPC_TIMEOUT_MS } }]);
  assert.equal(double.calls.remove.length, 1, "timeout is never resent");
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
  assert.deepEqual(double.calls.remove, [
    { projectId: "proj_remote", options: { timeoutMs: REMOVE_RPC_TIMEOUT_MS }, remote: true },
  ]);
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

test("R222 rename-session: public API timeout is outcomeUnknown and never resent; archived/not-found/generic errors are fixed sanitized verdicts", async () => {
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
