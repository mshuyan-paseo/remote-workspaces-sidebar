import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_REMOVAL_RETRY_DELAYS_MS,
  FALLBACK_CANDIDATE_ID,
  NoOnlineRemovalExecutorError,
  executeProjectRemoval,
  formatProjectRemovalError,
  isNoOnlineRemovalExecutorError,
  isTransportDisconnectedError,
  selectRemovalCandidates,
  shouldFailoverToNextCandidate,
} from "../client/project-removal.ts";
import { RemovalError } from "../shared/removal-errors.ts";

function transportError(message = "Transport not connected", cause) {
  return new Error(message, cause === undefined ? undefined : { cause });
}

/** Builds a `cause` chain of `hops` intermediate nodes above the given leaf error. */
function withCauseHops(leaf, hops) {
  let current = leaf;
  for (let i = 0; i < hops; i += 1) current = new Error("wrapper", { cause: current });
  return current;
}

/** Records every sleep and retry notification so tests can assert exact counts. */
function trackingHooks(sleepImplementation = async () => {}) {
  const sleeps = [];
  const retries = [];
  const attempts = [];
  return {
    sleeps,
    retries,
    attempts,
    sleep: async (ms) => {
      sleeps.push(ms);
      await sleepImplementation(ms);
    },
    onRetrying: (attempt, total) => retries.push([attempt, total]),
    onAttempting: () => attempts.push(1),
  };
}

// ---------------------------------------------------------------------------
// Hosts shared by the routing scenarios: the dictionary-first host is offline.
// ---------------------------------------------------------------------------
const HOME = { serverId: "srv_590uIxJJq6yM", label: "家-pc", status: "offline" };
const COMPANY = { serverId: "srv_nrFyUful_SWy", label: "公司-pc", status: "online" };
const LAPTOP = { serverId: "srv_zzLaptop", label: "公司-笔记本", status: "online" };

/** Builds a recording executor named after `host` (or a plain string for the fallback). */
function makeExecutor(host, name = typeof host === "string" ? host : host.label) {
  const serverId = typeof host === "string" ? host : host.serverId;
  const calls = [];
  let behaviour = async () => ({ removedWorkspaceIds: [name] });
  const invoke = async (input) => {
    calls.push(input);
    return behaviour(input);
  };
  return {
    calls,
    name,
    invoke,
    succeedWith(ids = [name]) {
      behaviour = async () => ({ removedWorkspaceIds: ids });
    },
    failWith(error) {
      behaviour = async () => {
        throw typeof error === "function" ? error() : error;
      };
    },
    /** Replaces the behaviour entirely, e.g. fail once then succeed. */
    behaveWith(next) {
      behaviour = next;
    },
    entry(overrideServerId = serverId) {
      return { id: Symbol(name), serverId: overrideServerId, invoke };
    },
  };
}

function poolOf(...executors) {
  return executors.map((executor) => executor.entry());
}

test("isTransportDisconnectedError matches direct transport messages", () => {
  assert.equal(isTransportDisconnectedError(new Error("Transport not connected")), true);
  assert.equal(isTransportDisconnectedError(new Error("transport not connected")), true);
  assert.equal(
    isTransportDisconnectedError(new Error("RPC failed: Transport   NOT connected (ws closed)")),
    true,
  );
});

test("isTransportDisconnectedError matches DAEMON_CONNECTION_LOST code", () => {
  assert.equal(isTransportDisconnectedError({ code: "DAEMON_CONNECTION_LOST" }), true);
  assert.equal(
    isTransportDisconnectedError(
      Object.assign(new Error("socket hang up"), { code: "DAEMON_CONNECTION_LOST" }),
    ),
    true,
  );
  assert.equal(isTransportDisconnectedError({ code: "ECONNREFUSED" }), false);
});

test("isTransportDisconnectedError walks nested causes within the depth bound", () => {
  assert.equal(isTransportDisconnectedError(transportError("wrapper", transportError())), true);
  // The error itself is depth 0; the cause chain is followed four more levels.
  assert.equal(isTransportDisconnectedError(withCauseHops(transportError(), 4)), true);
  assert.equal(isTransportDisconnectedError(withCauseHops(transportError(), 5)), false);
});

test("isTransportDisconnectedError terminates on cyclic cause chains", () => {
  const a = new Error("a");
  const b = new Error("b", { cause: a });
  a.cause = b;
  assert.equal(isTransportDisconnectedError(a), false);

  const self = new Error("self");
  self.cause = self;
  assert.equal(isTransportDisconnectedError(self), false);
});

test("isTransportDisconnectedError rejects ordinary errors and non-error values", () => {
  assert.equal(isTransportDisconnectedError(new Error("Project not found")), false);
  assert.equal(isTransportDisconnectedError("Transport not connected"), false);
  assert.equal(isTransportDisconnectedError(null), false);
  assert.equal(isTransportDisconnectedError(undefined), false);
  assert.equal(isTransportDisconnectedError(42), false);
});

// ---------------------------------------------------------------------------
// Candidate selection
// ---------------------------------------------------------------------------

test("selectRemovalCandidates prefers the online target, then online relays, and skips the offline host", () => {
  const home = makeExecutor(HOME, "home");
  const company = makeExecutor(COMPANY, "company");
  const laptop = makeExecutor(LAPTOP, "laptop");
  const candidates = selectRemovalCandidates({
    targetServerId: COMPANY.serverId,
    hosts: [HOME, COMPANY, LAPTOP],
    poolEntries: poolOf(home, laptop, company),
    fallbackInvoke: makeExecutor("fallback").invoke,
  });
  assert.deepEqual(
    candidates.map((c) => [c.serverId, c.isDirectTarget]),
    [
      [COMPANY.serverId, true],
      [LAPTOP.serverId, false],
    ],
  );
  assert.equal(candidates[0].invoke, company.invoke);
  assert.equal(candidates[1].invoke, laptop.invoke);
  assert.equal(
    candidates.some((c) => c.serverId === HOME.serverId),
    false,
    "the offline 家-pc executor must never be selected",
  );
  assert.equal(candidates.some((c) => c.id === FALLBACK_CANDIDATE_ID), false);
});

test("selectRemovalCandidates orders relays by serverId code points regardless of pool order", () => {
  const laptop = makeExecutor(LAPTOP, "laptop");
  const company = makeExecutor(COMPANY, "company");
  const home = makeExecutor(HOME, "home");
  const candidates = selectRemovalCandidates({
    targetServerId: "srv_target",
    hosts: [COMPANY, LAPTOP, HOME],
    poolEntries: poolOf(laptop, company, home),
    fallbackInvoke: makeExecutor("fallback").invoke,
  });
  assert.deepEqual(candidates.map((c) => c.serverId), [COMPANY.serverId, LAPTOP.serverId]);
  assert.ok(candidates.every((c) => c.isDirectTarget === false));
});

test("selectRemovalCandidates skips connecting and error hosts and puts unknown entries last", () => {
  const known = makeExecutor("known");
  const connecting = makeExecutor("connecting");
  const errored = makeExecutor("errored");
  const unknown = makeExecutor("unknown");
  const candidates = selectRemovalCandidates({
    targetServerId: "srv_target",
    hosts: [
      { serverId: "srv_known", label: "k", status: "online" },
      { serverId: "srv_connecting", label: "c", status: "connecting" },
      { serverId: "srv_errored", label: "e", status: "error" },
    ],
    poolEntries: [
      unknown.entry(null),
      connecting.entry("srv_connecting"),
      errored.entry("srv_errored"),
      known.entry("srv_known"),
    ],
    fallbackInvoke: makeExecutor("fallback").invoke,
  });
  assert.deepEqual(candidates.map((c) => c.serverId), ["srv_known", null]);
  assert.equal(candidates[1].invoke, unknown.invoke);
});

test("selectRemovalCandidates falls back to the caller's invoke only when the pool is empty", () => {
  const fallback = makeExecutor("fallback");
  const [candidate] = selectRemovalCandidates({
    targetServerId: "srv_target",
    hosts: [HOME],
    poolEntries: [],
    fallbackInvoke: fallback.invoke,
  });
  assert.equal(candidate.id, FALLBACK_CANDIDATE_ID);
  assert.equal(candidate.serverId, null);
  assert.equal(candidate.isDirectTarget, false);
  assert.equal(candidate.invoke, fallback.invoke);

  const homeOnly = selectRemovalCandidates({
    targetServerId: "srv_target",
    hosts: [HOME],
    poolEntries: poolOf(makeExecutor(HOME, "home")),
    fallbackInvoke: fallback.invoke,
  });
  assert.deepEqual(homeOnly, [], "a non-empty pool never falls back to the bound invoke");
});

// ---------------------------------------------------------------------------
// Failover decision
// ---------------------------------------------------------------------------

test("shouldFailoverToNextCandidate fails over on pre-connection executor and local daemon errors", () => {
  const failovers = [
    new Error("Unknown plugin RPC remote-workspaces-sidebar.remove-project"),
    new Error("Plugin has stopped"),
    new Error("Paseo host is disconnected"),
    new Error("Paseo client is released"),
    new Error("Paseo connection changed"),
    new Error("rpc handler not found"),
    new RemovalError("RWS_LOCAL_DAEMON_UNAVAILABLE", "本机 Paseo daemon local-credential 凭据格式无效"),
    new RemovalError("RWS_LOCAL_DAEMON_UNAVAILABLE", "未检测到运行中的 Paseo daemon 监听地址（paseo.pid 缺失或无效）"),
    new RemovalError("RWS_LOCAL_DAEMON_UNAVAILABLE", "Paseo daemon 连接已关闭"),
  ];
  for (const error of failovers) {
    assert.equal(shouldFailoverToNextCandidate(error, true), true, String(error));
    assert.equal(shouldFailoverToNextCandidate(error, false), true, String(error));
  }
});

test("G3-03: shouldFailoverToNextCandidate never resends on a transport disconnect (unknown outcome)", () => {
  const unknown = [
    transportError(),
    { code: "DAEMON_CONNECTION_LOST" },
    withCauseHops(transportError(), 2),
    new Error("等待目标主机 srv_x 移除项目响应超时", { cause: transportError() }),
  ];
  for (const error of unknown) {
    assert.equal(shouldFailoverToNextCandidate(error, true), false, String(error));
    assert.equal(shouldFailoverToNextCandidate(error, false), false, String(error));
  }
});

test("shouldFailoverToNextCandidate only fails over on coded relay route errors when forwarding", () => {
  // Coded messages from a v0.7.1+ server: the code alone decides.
  const routeErrors = [
    new RemovalError("RWS_ROUTE_UNAVAILABLE", "无法路由到目标主机 srv_x（请确认该主机已配对且在线）"),
    new RemovalError("RWS_ROUTE_UNAVAILABLE", "目标主机 srv_x 路由建立失败"),
    new RemovalError("RWS_ROUTE_UNAVAILABLE", "连接目标主机 srv_x 超时"),
    new RemovalError("RWS_ROUTE_UNAVAILABLE", "等待目标主机 srv_x 握手超时"),
    new RemovalError("RWS_ROUTE_UNAVAILABLE", "目标主机 srv_x 拒绝连接：rejected"),
    new RemovalError("RWS_ROUTE_UNAVAILABLE", "到目标主机 srv_x 的路由已断开"),
  ];
  for (const error of routeErrors) {
    assert.equal(shouldFailoverToNextCandidate(error, false), true, String(error));
    assert.equal(shouldFailoverToNextCandidate(error, true), false, String(error));
  }
  // Since v0.7.2 the LEGACY_* text fallbacks are gone: the same failures as
  // bare uncoded text (a downgraded pre-0.7.1 server) are unknown errors and
  // never fail over, in either direction.
  const uncoded = [
    new Error("无法路由到目标主机 srv_x"),
    new Error("目标主机 srv_x 路由建立失败"),
    new Error("连接目标主机 srv_x 超时"),
    new Error("等待目标主机 srv_x 握手超时"),
    new Error("目标主机 srv_x 拒绝连接：rejected"),
    new Error("到目标主机 srv_x 的路由已断开"),
    new Error("host_offline"),
    new Error("unknown host srv_x"),
    new Error("host not found"),
    new Error("route closed"),
    new Error("not paired"),
  ];
  for (const error of uncoded) {
    assert.equal(shouldFailoverToNextCandidate(error, false), false, String(error));
    assert.equal(shouldFailoverToNextCandidate(error, true), false, String(error));
  }
});

test("shouldFailoverToNextCandidate never fails over on business rejections or post-send timeouts", () => {
  const final = [
    new RemovalError("RWS_TARGET_REJECTED", "Project not found"),
    new RemovalError("RWS_TARGET_REJECTED", "目标主机 srv_x 移除项目失败"),
    new RemovalError("RWS_TARGET_REJECTED", "目标主机 srv_x 拒绝移除该项目"),
    new RemovalError("RWS_TARGET_REJECTED", "本机移除项目失败"),
    new RemovalError("RWS_TARGET_REJECTED", "本机拒绝移除该项目"),
    new RemovalError("RWS_INVALID_INPUT", "缺少目标主机 ID 或项目 ID"),
    new RemovalError("RWS_RESPONSE_TIMEOUT", "等待目标主机 srv_x 移除项目响应超时"),
    new RemovalError("RWS_RESPONSE_TIMEOUT", "等待本机移除项目响应超时"),
    new RemovalError("RWS_RESPONSE_TIMEOUT", "移除请求已发出但连接中断，结果未知：Paseo daemon 连接已关闭"),
    // Uncoded text from a server older than v0.7.1.
    new Error("Project not found"),
    new Error("目标主机 srv_x 移除项目失败"),
    new Error("本机拒绝移除该项目"),
    new Error("移除目标主机 srv_x 上的项目失败"),
    new Error("缺少目标主机 ID 或项目 ID"),
    new Error("等待目标主机 srv_x 移除项目响应超时"),
    new Error("等待本机移除项目响应超时"),
    new Error("something else went wrong"),
    // G3-03: a transport disconnect is an unknown outcome (request may have been applied), final.
    transportError(),
    { code: "DAEMON_CONNECTION_LOST" },
  ];
  for (const error of final) {
    assert.equal(shouldFailoverToNextCandidate(error, true), false, String(error));
    assert.equal(shouldFailoverToNextCandidate(error, false), false, String(error));
  }
  // A coded post-send timeout stays final even when wrapped under other errors.
  const wrapped = new Error("wrapper", { cause: new RemovalError("RWS_RESPONSE_TIMEOUT", "等待目标主机 srv_x 移除项目响应超时") });
  assert.equal(shouldFailoverToNextCandidate(wrapped, false), false);
  const codedWrap = new Error("RPC failed", { cause: new RemovalError("RWS_RESPONSE_TIMEOUT", "…") });
  assert.equal(shouldFailoverToNextCandidate(codedWrap, false), false);
  // G3-03: an uncoded transport cause is an unknown outcome and never fails over, even under prose.
  const uncodedWithTransportCause = new Error("等待目标主机 srv_x 移除项目响应超时", { cause: transportError() });
  assert.equal(shouldFailoverToNextCandidate(uncodedWithTransportCause, false), false);
});

// ---------------------------------------------------------------------------
// executeProjectRemoval
// ---------------------------------------------------------------------------

function baseOptions(executors, hosts, overrides = {}) {
  return {
    targetServerId: COMPANY.serverId,
    projectId: "proj_1",
    hostOnline: true,
    getHosts: () => hosts,
    getPoolEntries: () => poolOf(...executors),
    fallbackInvoke: makeExecutor("fallback").invoke,
    ...overrides,
  };
}

test("executeProjectRemoval uses the online target host directly", async () => {
  const home = makeExecutor(HOME, "home");
  const company = makeExecutor(COMPANY, "company");
  const laptop = makeExecutor(LAPTOP, "laptop");
  const hooks = trackingHooks();
  const result = await executeProjectRemoval(
    baseOptions([home, company, laptop], [HOME, COMPANY, LAPTOP], { ...hooks }),
  );
  assert.deepEqual(result, { removedWorkspaceIds: ["company"] });
  assert.deepEqual(company.calls, [{ serverId: COMPANY.serverId, projectId: "proj_1" }]);
  assert.equal(laptop.calls.length, 0);
  assert.equal(home.calls.length, 0);
  assert.deepEqual(hooks.sleeps, []);
  assert.deepEqual(hooks.retries, []);
  assert.equal(hooks.attempts.length, 1);
});

test("G3-03: executeProjectRemoval does not fail over to a relay on a transport drop (unknown outcome)", async () => {
  const company = makeExecutor(COMPANY, "company");
  company.failWith(transportError);
  const laptop = makeExecutor(LAPTOP, "laptop");
  const home = makeExecutor(HOME, "home");
  const hooks = trackingHooks();
  await assert.rejects(
    executeProjectRemoval(baseOptions([home, company, laptop], [HOME, COMPANY, LAPTOP], { ...hooks })),
    (error) => isTransportDisconnectedError(error),
  );
  assert.equal(company.calls.length, 1);
  assert.equal(laptop.calls.length, 0, "a potentially-applied removal must not be resent via another executor");
  assert.equal(home.calls.length, 0);
  assert.deepEqual(hooks.sleeps, []);
  assert.deepEqual(hooks.retries, []);
});

test("executeProjectRemoval fails over on executor-unavailable and coded local daemon errors", async () => {
  const failures = [
    // SDK executor-unavailable texts (no code, matched by their stable English).
    () => new Error("Unknown plugin RPC remote-workspaces-sidebar.remove-project"),
    () => new Error("Plugin has stopped"),
    // Local daemon failures carry a code since v0.7.1; the uncoded pre-0.7.1
    // prose no longer fails over (see the failover-decision tests above).
    () => new RemovalError("RWS_LOCAL_DAEMON_UNAVAILABLE", "本机 Paseo daemon local-credential 凭据格式无效"),
    () => new RemovalError("RWS_LOCAL_DAEMON_UNAVAILABLE", "当前主机使用本地管道或 Unix Socket 监听，暂不支持通过该通道移除项目"),
  ];
  for (const fail of failures) {
    const company = makeExecutor(COMPANY, "company");
    company.failWith(fail);
    const laptop = makeExecutor(LAPTOP, "laptop");
    const result = await executeProjectRemoval(
      baseOptions([company, laptop], [COMPANY, LAPTOP], { ...trackingHooks() }),
    );
    assert.deepEqual(result, { removedWorkspaceIds: ["laptop"] }, String(fail()));
    assert.equal(laptop.calls.length, 1);
  }
});

test("executeProjectRemoval moves to the next relay when a relay cannot route to the target", async () => {
  // Route failures carry RWS_ROUTE_UNAVAILABLE since v0.7.1; the uncoded
  // pre-0.7.1 prose no longer fails over (see the failover-decision tests).
  const routeFailures = [
    () => new RemovalError("RWS_ROUTE_UNAVAILABLE", "无法路由到目标主机 srv_target（请确认该主机已配对且在线）"),
    () => new RemovalError("RWS_ROUTE_UNAVAILABLE", "目标主机 srv_target 路由建立失败"),
    () => new RemovalError("RWS_ROUTE_UNAVAILABLE", "host_offline"),
  ];
  for (const fail of routeFailures) {
    const company = makeExecutor(COMPANY, "company");
    company.failWith(fail);
    const laptop = makeExecutor(LAPTOP, "laptop");
    const hooks = trackingHooks();
    const result = await executeProjectRemoval(
      baseOptions([company, laptop], [COMPANY, LAPTOP, { serverId: "srv_target", status: "online" }], {
        ...hooks,
        targetServerId: "srv_target",
      }),
    );
    assert.deepEqual(result, { removedWorkspaceIds: ["laptop"] }, String(fail()));
    assert.equal(company.calls.length, 1);
    assert.deepEqual(hooks.sleeps, []);
  }
});

test("executeProjectRemoval neither fails over nor retries on business rejections", async () => {
  const rejections = [
    () => new RemovalError("RWS_TARGET_REJECTED", "Project not found"),
    () => new RemovalError("RWS_TARGET_REJECTED", "目标主机 srv_x 移除项目失败"),
    () => new RemovalError("RWS_TARGET_REJECTED", "本机拒绝移除该项目"),
    () => new RemovalError("RWS_RESPONSE_TIMEOUT", "等待目标主机 srv_nrFyUful_SWy 移除项目响应超时"),
    () =>
      new RemovalError(
        "RWS_RESPONSE_TIMEOUT",
        "移除请求已发出但连接中断，结果未知：Paseo daemon 连接已关闭",
      ),
  ];
  for (const fail of rejections) {
    const company = makeExecutor(COMPANY, "company");
    company.failWith(fail);
    const laptop = makeExecutor(LAPTOP, "laptop");
    const hooks = trackingHooks();
    await assert.rejects(
      executeProjectRemoval(baseOptions([company, laptop], [COMPANY, LAPTOP], { ...hooks })),
      (error) => error.message === fail().message,
    );
    assert.equal(company.calls.length, 1, String(fail()));
    assert.equal(laptop.calls.length, 0, String(fail()));
    assert.deepEqual(hooks.sleeps, []);
    assert.deepEqual(hooks.retries, []);
  }
});

test("executeProjectRemoval moves to the next relay on a coded route failure and on a coded local daemon failure", async () => {
  const codedFailures = [
    () => new RemovalError("RWS_ROUTE_UNAVAILABLE", "无法路由到目标主机 srv_target"),
    () => new RemovalError("RWS_ROUTE_UNAVAILABLE", "移除请求路由建立失败"),
    () => new RemovalError("RWS_LOCAL_DAEMON_UNAVAILABLE", "本机 Paseo daemon 连接已关闭"),
  ];
  for (const fail of codedFailures) {
    const company = makeExecutor(COMPANY, "company");
    company.failWith(fail);
    const laptop = makeExecutor(LAPTOP, "laptop");
    const hooks = trackingHooks();
    const result = await executeProjectRemoval(
      baseOptions([company, laptop], [COMPANY, LAPTOP, { serverId: "srv_target", status: "online" }], {
        ...hooks,
        targetServerId: "srv_target",
      }),
    );
    assert.deepEqual(result, { removedWorkspaceIds: ["laptop"] }, String(fail()));
    assert.equal(company.calls.length, 1);
    assert.deepEqual(hooks.sleeps, []);
  }
});

test("executeProjectRemoval waits for reconnecting plugin hosts and re-routes once they are online", async () => {
  const home = makeExecutor(HOME, "home");
  const company = makeExecutor(COMPANY, "company");
  const target = { serverId: "srv_target", label: "目标", status: "online" };
  let hosts = [target, { ...HOME, status: "connecting" }, { ...COMPANY, status: "connecting" }];
  const hooks = trackingHooks(async () => {
    hosts = [target, HOME, COMPANY];
  });
  const result = await executeProjectRemoval(
    baseOptions([home, company], hosts, {
      ...hooks,
      targetServerId: target.serverId,
      getHosts: () => hosts,
      retryDelaysMs: [1000, 2000],
    }),
  );
  assert.deepEqual(result, { removedWorkspaceIds: ["company"] });
  assert.deepEqual(hooks.sleeps, [1000]);
  assert.deepEqual(hooks.retries, [[1, 2]]);
  assert.equal(company.calls.length, 1, "no request is sent while the pool hosts are still connecting");
  assert.equal(home.calls.length, 0, "the host that came back offline stays skipped");
  assert.equal(hooks.attempts.length, 1, "the empty-candidate round never attempts");
});

test("executeProjectRemoval fast-fails when every pool host is offline", async () => {
  const home = makeExecutor(HOME, "home");
  const laptop = makeExecutor(LAPTOP, "laptop");
  const hooks = trackingHooks();
  await assert.rejects(
    executeProjectRemoval(
      baseOptions([home, laptop], [{ ...HOME, status: "offline" }, { ...LAPTOP, status: "offline" }], {
        ...hooks,
        targetServerId: "srv_target",
      }),
    ),
    (error) => isNoOnlineRemovalExecutorError(error) && error.offlineLabels.join() === "家-pc,公司-笔记本",
  );
  assert.deepEqual(hooks.sleeps, [], "no delay is waited when nobody is reconnecting");
  assert.deepEqual(hooks.retries, []);
  assert.equal(home.calls.length + laptop.calls.length, 0);
});

test("executeProjectRemoval retries a round of pre-connection failures and re-reads the pool", async () => {
  const company = makeExecutor(COMPANY, "company");
  const laptop = makeExecutor(LAPTOP, "laptop");
  let round = 0;
  company.behaveWith(async () => {
    if (round++ === 0) throw new Error("Plugin has stopped");
    return { removedWorkspaceIds: ["late"] };
  });
  // G3-03: a reconnecting pool host (not a transport drop) authorizes the bounded retry round.
  let hosts = [COMPANY, { ...LAPTOP, status: "connecting" }];
  const hooks = trackingHooks(async () => { hosts = [COMPANY, LAPTOP]; });
  const result = await executeProjectRemoval(
    baseOptions([company, laptop], hosts, { ...hooks, getHosts: () => hosts }),
  );
  assert.deepEqual(result, { removedWorkspaceIds: ["late"] });
  assert.deepEqual(hooks.sleeps, [1000]);
  assert.deepEqual(hooks.retries, [[1, 2]]);
  assert.equal(hooks.attempts.length, 2, "onAttempting runs once per round");
  assert.equal(company.calls.length, 2);
  assert.equal(laptop.calls.length, 0, "the connecting host is not contacted until it is online");
});

test("executeProjectRemoval retries while a pool host is connecting even without a transport error", async () => {
  const company = makeExecutor(COMPANY, "company");
  company.failWith(() => new RemovalError("RWS_ROUTE_UNAVAILABLE", "无法路由到目标主机 srv_target"));
  const laptop = makeExecutor(LAPTOP, "laptop");
  let hosts = [COMPANY, { ...LAPTOP, status: "connecting" }, { serverId: "srv_target", status: "online" }];
  const hooks = trackingHooks(async () => {
    hosts = [COMPANY, LAPTOP, { serverId: "srv_target", status: "online" }];
  });
  const result = await executeProjectRemoval(
    baseOptions([company, laptop], hosts, {
      ...hooks,
      targetServerId: "srv_target",
      getHosts: () => hosts,
    }),
  );
  assert.deepEqual(result, { removedWorkspaceIds: ["laptop"] });
  assert.deepEqual(hooks.sleeps, [1000]);
  assert.equal(company.calls.length, 2, "the first relay is retried in the next round");
  assert.equal(laptop.calls.length, 1);
});

test("executeProjectRemoval does not retry relay route failures when nothing is reconnecting", async () => {
  const company = makeExecutor(COMPANY, "company");
  company.failWith(() => new RemovalError("RWS_ROUTE_UNAVAILABLE", "无法路由到目标主机 srv_target"));
  const hooks = trackingHooks();
  await assert.rejects(
    executeProjectRemoval(
      baseOptions([company], [COMPANY, { serverId: "srv_target", status: "online" }], {
        ...hooks,
        targetServerId: "srv_target",
      }),
    ),
    /无法路由到目标主机/,
  );
  assert.equal(company.calls.length, 1);
  assert.deepEqual(hooks.sleeps, []);
  assert.deepEqual(hooks.retries, []);
});

test("executeProjectRemoval never retries when the target host is offline", async () => {
  const company = makeExecutor(COMPANY, "company");
  company.failWith(() => transportError());
  const hooks = trackingHooks();
  await assert.rejects(
    executeProjectRemoval(
      baseOptions([company], [COMPANY, HOME], {
        ...hooks,
        targetServerId: HOME.serverId,
        hostOnline: true,
      }),
    ),
    (error) => isTransportDisconnectedError(error),
  );
  assert.equal(company.calls.length, 1);
  assert.deepEqual(hooks.sleeps, []);
});

test("executeProjectRemoval honours getHosts over the static hostOnline flag", async () => {
  const fallback = makeExecutor("fallback");
  fallback.failWith(() => transportError());
  const hooks = trackingHooks();
  await assert.rejects(
    executeProjectRemoval(
      baseOptions([], [{ ...COMPANY, status: "offline" }], {
        ...hooks,
        getPoolEntries: () => [],
        fallbackInvoke: fallback.invoke,
        hostOnline: true,
      }),
    ),
    (error) => isTransportDisconnectedError(error),
  );
  assert.equal(fallback.calls.length, 1);
  assert.deepEqual(hooks.sleeps, [], "the live offline status must suppress the retry");
});

test("executeProjectRemoval exhausts retries and throws the last error", async () => {
  const company = makeExecutor(COMPANY, "company");
  const laptop = makeExecutor(LAPTOP, "laptop");
  const reconnecting = makeExecutor({ serverId: "srv_reconnecting", label: "重连中", status: "connecting" }, "reconnecting");
  let count = 0;
  const fail = () => new Error(`Plugin has stopped (attempt ${++count})`);
  company.failWith(fail);
  laptop.failWith(fail);
  // G3-03: a pool host that stays "connecting" authorizes bounded retries; pre-connection failures
  // fail over across candidates. A transport drop would instead be final (no retry).
  const hosts = [COMPANY, LAPTOP, { serverId: "srv_reconnecting", label: "重连中", status: "connecting" }];
  const hooks = trackingHooks();
  await assert.rejects(
    executeProjectRemoval(baseOptions([company, laptop, reconnecting], hosts, { ...hooks })),
    /attempt 6\)$/,
  );
  assert.equal(company.calls.length, 3);
  assert.equal(laptop.calls.length, 3);
  assert.equal(reconnecting.calls.length, 0, "a connecting host is never contacted");
  assert.deepEqual(hooks.sleeps, [1000, 2000]);
  assert.deepEqual(hooks.retries, [
    [1, 2],
    [2, 2],
  ]);
  assert.deepEqual(DEFAULT_REMOVAL_RETRY_DELAYS_MS, [1000, 2000]);
});

test("executeProjectRemoval stops before the next candidate when cancelled", async () => {
  const company = makeExecutor(COMPANY, "company");
  const laptop = makeExecutor(LAPTOP, "laptop");
  const hooks = trackingHooks();
  let cancelled = false;
  company.failWith(() => {
    cancelled = true;
    throw transportError();
  });
  await assert.rejects(
    executeProjectRemoval(
      baseOptions([company, laptop], [COMPANY, LAPTOP], {
        ...hooks,
        isCancelled: () => cancelled,
      }),
    ),
    (error) => isTransportDisconnectedError(error),
  );
  assert.equal(company.calls.length, 1);
  assert.equal(laptop.calls.length, 0, "a cancelled removal must not contact the next relay");
  assert.deepEqual(hooks.sleeps, []);
  assert.deepEqual(hooks.retries, []);
});

test("executeProjectRemoval uses the bound fallback invoke when the pool is empty", async () => {
  const fallback = makeExecutor("fallback");
  const hooks = trackingHooks();
  const result = await executeProjectRemoval(
    baseOptions([], [COMPANY], {
      ...hooks,
      getPoolEntries: () => [],
      fallbackInvoke: fallback.invoke,
    }),
  );
  assert.deepEqual(result, { removedWorkspaceIds: ["fallback"] });
  assert.equal(fallback.calls.length, 1);
  assert.deepEqual(hooks.sleeps, []);
  assert.deepEqual(hooks.retries, []);
});

test("G3-03: a transport drop on the bound fallback is an unknown outcome — no retry, no resend", async () => {
  const fallback = makeExecutor("fallback");
  fallback.failWith(() => transportError());
  const hooks = trackingHooks();
  await assert.rejects(
    executeProjectRemoval(
      baseOptions([], [COMPANY], {
        ...hooks,
        getPoolEntries: () => [],
        fallbackInvoke: fallback.invoke,
      }),
    ),
    (error) => isTransportDisconnectedError(error),
  );
  assert.equal(fallback.calls.length, 1, "a potentially-applied removal is never resent");
  assert.deepEqual(hooks.sleeps, []);
  assert.deepEqual(hooks.retries, []);
});

test("executeProjectRemoval with an empty pool still honours cancellation", async () => {
  const fallback = makeExecutor("fallback");
  fallback.failWith(() => transportError());
  const hooks = trackingHooks();
  await assert.rejects(
    executeProjectRemoval(
      baseOptions([], [COMPANY], {
        ...hooks,
        getPoolEntries: () => [],
        fallbackInvoke: fallback.invoke,
        isCancelled: () => true,
      }),
    ),
    (error) => isTransportDisconnectedError(error),
  );
  assert.equal(fallback.calls.length, 1);
  assert.deepEqual(hooks.sleeps, []);
  assert.deepEqual(hooks.retries, []);
});

test("executeProjectRemoval really waits when no sleep is injected", async () => {
  const company = makeExecutor(COMPANY, "company");
  const laptop = makeExecutor(LAPTOP, "laptop");
  let round = 0;
  company.behaveWith(async () => {
    if (round++ === 0) throw new Error("Plugin has stopped");
    return { removedWorkspaceIds: ["ok"] };
  });
  // G3-03: a reconnecting pool host authorizes the retry; no sleep is injected so the real one waits.
  let hosts = [COMPANY, { ...LAPTOP, status: "connecting" }];
  const started = Date.now();
  await executeProjectRemoval(
    baseOptions([company, laptop], hosts, {
      getHosts: () => hosts,
      retryDelaysMs: [20],
      onRetrying: () => { hosts = [COMPANY, LAPTOP]; },
    }),
  );
  assert.ok(Date.now() - started >= 15, "the default sleep should have waited");
});

test("G3-RWS-03: abort signal clears the real defaultSleep timer immediately", async () => {
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const pending = new Set();
  let cleared = 0;
  globalThis.setTimeout = (fn, ms, ...args) => {
    const id = originalSetTimeout(fn, ms, ...args);
    if (typeof ms === "number" && ms >= 1_000) pending.add(id);
    return id;
  };
  globalThis.clearTimeout = (id) => {
    if (pending.delete(id)) cleared += 1;
    return originalClearTimeout(id);
  };
  try {
    const company = makeExecutor(COMPANY, "company");
    const laptop = makeExecutor(LAPTOP, "laptop");
    company.failWith(() => new Error("Plugin has stopped"));
    const controller = new AbortController();
    const hosts = [COMPANY, { ...LAPTOP, status: "connecting" }];
    const started = Date.now();
    await assert.rejects(
      executeProjectRemoval(
        baseOptions([company, laptop], hosts, {
          retryDelaysMs: [1_200],
          signal: controller.signal,
          onRetrying: () => {
            originalSetTimeout(() => controller.abort(), 15);
          },
        }),
      ),
    );
    assert.ok(cleared >= 1, `abort must clear the pending defaultSleep timeout (cleared=${cleared})`);
    assert.ok(Date.now() - started < 400, `abort must wake immediately, took ${Date.now() - started}ms`);
  } finally {
    for (const id of pending) originalClearTimeout(id);
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
});

// ---------------------------------------------------------------------------
// Error formatting
// ---------------------------------------------------------------------------

const formatHosts = [HOME, COMPANY, LAPTOP];

const noOnline = (offline = ["家-pc"], connecting = []) => new NoOnlineRemovalExecutorError(offline, connecting);

test("formatProjectRemovalError explains an offline target host", () => {
  const expected =
    "目标主机当前离线，无法执行移除操作。请待目标主机恢复在线后重试，或点击下方复制 CLI 命令在目标主机执行。";
  assert.equal(
    formatProjectRemovalError(transportError(), { hostOnline: false, hosts: formatHosts }),
    expected,
  );
  assert.equal(
    formatProjectRemovalError(noOnline(), { hostOnline: false, hosts: formatHosts }),
    expected,
  );
});

test("formatProjectRemovalError lists reconnecting and offline plugin hosts", () => {
  const message = formatProjectRemovalError(noOnline(["家-pc", "公司-pc"], ["公司-笔记本"]), {
    hostOnline: true,
    hosts: formatHosts,
  });
  assert.match(message, /当前没有在线的侧边栏插件宿主主机可用于执行移除/);
  assert.match(message, /重连中：公司-笔记本/);
  assert.match(message, /离线：家-pc、公司-pc/);
  assert.match(message, /请待任一已安装本插件的主机恢复在线后重试/);
  assert.match(message, /复制 CLI 命令在目标主机执行/);
});

test("formatProjectRemovalError gives the generic hint when no plugin host labels are known", () => {
  const message = formatProjectRemovalError(noOnline([], []), { hostOnline: true, hosts: formatHosts });
  assert.equal(
    message,
    "当前没有在线的侧边栏插件宿主主机可用于执行移除。请待任一已安装本插件的主机恢复在线后重试，或点击下方复制 CLI 命令在目标主机执行。",
  );
});

test("G3-03: formatProjectRemovalError reports an unknown outcome on a transport drop (no auto-resend)", () => {
  assert.equal(
    formatProjectRemovalError(transportError(), { hostOnline: true, hosts: formatHosts }),
    "移除请求可能已发出但连接中断，结果未知，未自动重发。请刷新核对项目状态后再决定是否重试，或点击下方复制 CLI 命令在目标主机执行。",
  );
});

test("formatProjectRemovalError passes business errors through unchanged", () => {
  assert.equal(
    formatProjectRemovalError(new Error("Project not found"), { hostOnline: true, hosts: formatHosts }),
    "Project not found",
  );
  assert.equal(formatProjectRemovalError("plain string", { hostOnline: true, hosts: formatHosts }), "plain string");
  assert.equal(formatProjectRemovalError(404, { hostOnline: false, hosts: formatHosts }), "404");
  assert.equal(formatProjectRemovalError(new Error(""), { hostOnline: true, hosts: formatHosts }), "Error");
});

// ---------------------------------------------------------------------------
// Transport-layer cleaning of the displayed text (SB-R2-P2-2)
// ---------------------------------------------------------------------------

/**
 * Builds the error exactly as the real host chain does:
 * - the daemon answers a failed handler with
 *   `{ error: "Request failed: " + err.message, code: "handler_error" }`
 *   (app.asar, session `rpc_error` emitter);
 * - the app's `DaemonRpcError` joins `[error, requestType=<type>, code=<code>]`
 *   into `message` and exposes the daemon text as `userMessage`
 *   (0.20.3 renderer bundle, `class M extends Error` / `DaemonRpcError`).
 * Plugin RPCs travel as `plugin.rpc.invoke.request`.
 */
function daemonRpcError(handlerMessage, { requestType = "plugin.rpc.invoke.request", code = "handler_error" } = {}) {
  const errorText = `Request failed: ${handlerMessage}`;
  const parts = [errorText];
  if (requestType) parts.push(`requestType=${requestType}`);
  if (code) parts.push(`code=${code}`);
  const error = new Error(parts.join(" "));
  error.name = "DaemonRpcError";
  error.requestType = requestType;
  error.code = code;
  error.userMessage = errorText;
  return error;
}

test("formatProjectRemovalError strips the real daemon/client wrapping from a coded failure", () => {
  const error = daemonRpcError("[RWS_TARGET_REJECTED] Project not found");
  assert.equal(
    formatProjectRemovalError(error, { hostOnline: true, hosts: formatHosts }),
    "Project not found",
  );
});

test("formatProjectRemovalError prefers userMessage over the suffixed message", () => {
  const error = daemonRpcError("[RWS_RESPONSE_TIMEOUT] 移除请求已发出但连接中断，结果未知：连接已关闭");
  assert.equal(
    formatProjectRemovalError(error, { hostOnline: true, hosts: formatHosts }),
    "移除请求已发出但连接中断，结果未知：连接已关闭",
  );
});

test("formatProjectRemovalError cleans a wrapped message that has no userMessage", () => {
  const error = new Error(
    "Request failed: 前缀 [RWS_RESPONSE_TIMEOUT] 移除请求已发出但连接中断，结果未知：详情 requestType=plugin.rpc.invoke.request code=handler_error",
  );
  assert.equal(
    formatProjectRemovalError(error, { hostOnline: true, hosts: formatHosts }),
    "前缀 移除请求已发出但连接中断，结果未知：详情",
  );
});

test("formatProjectRemovalError never points at a host-switching settings UI", () => {
  const errors = [
    transportError(),
    noOnline(),
    noOnline(["家-pc"], ["公司-笔记本"]),
    new Error("Project not found"),
    "plain string",
  ];
  const messages = errors.flatMap((error) => [
    formatProjectRemovalError(error, { hostOnline: true, hosts: formatHosts }),
    formatProjectRemovalError(error, { hostOnline: false, hosts: formatHosts }),
  ]);
  assert.ok(messages.length >= 10);
  for (const message of messages) {
    assert.doesNotMatch(message, /设置/, message);
    assert.doesNotMatch(message, /切换/, message);
    assert.doesNotMatch(message, /设置 → 侧边栏/, message);
    assert.doesNotMatch(message, /切换到在线/, message);
  }
});

// ---------------------------------------------------------------------------
// RWS-1 (dispatch 100-D): the host 30s RPC cap can still reject a slow removal
// with a bare "Plugin RPC timed out" before the plugin's structured timeout.
// That text must map to the REQ-04 unknown-outcome guidance and never resend.
// ---------------------------------------------------------------------------

test("RWS-1: a bare host 'Plugin RPC timed out' maps to the REQ-04 unknown-outcome guidance and never resends", () => {
  const hostTimeout = new Error("Plugin RPC timed out: remote-workspaces-sidebar.remove-project");
  assert.equal(shouldFailoverToNextCandidate(hostTimeout, true), false, "never resend a possibly-applied removal");
  assert.equal(shouldFailoverToNextCandidate(hostTimeout, false), false);
  assert.equal(
    formatProjectRemovalError(hostTimeout, { hostOnline: true, hosts: formatHosts }),
    "移除项目响应超时，远端执行结果未知，未自动重发，请刷新核对项目状态。",
  );
  // The host may wrap the timeout in the daemon/client RPC error chain.
  const wrapped = new Error(
    "Request failed: Plugin RPC timed out: remote-workspaces-sidebar.remove-project requestType=plugin.rpc.invoke.request code=timeout",
  );
  assert.equal(
    formatProjectRemovalError(wrapped, { hostOnline: true, hosts: formatHosts }),
    "移除项目响应超时，远端执行结果未知，未自动重发，请刷新核对项目状态。",
  );
  assert.equal(shouldFailoverToNextCandidate(wrapped, false), false);
});

// ---------------------------------------------------------------------------
// R222-R1 M01: explicit force:true is forwarded only when requested; a
// recoverable blocked response returns to the UI without failover/retry.
// ---------------------------------------------------------------------------

test("R222-R1 M01: executeProjectRemoval omits force by default and forwards force:true only on the explicit forced attempt", async () => {
  const company = makeExecutor(COMPANY, "company");
  const hosts = [COMPANY, LAPTOP, { serverId: "srv_target", status: "online" }];

  const normal = await executeProjectRemoval(baseOptions([company], hosts));
  assert.deepEqual(normal, { removedWorkspaceIds: ["company"] });
  assert.deepEqual(company.calls[0], { serverId: COMPANY.serverId, projectId: "proj_1" });
  assert.equal(Object.prototype.hasOwnProperty.call(company.calls[0], "force"), false, "first/default attempt has no force flag");

  const forced = await executeProjectRemoval(baseOptions([company], hosts, { force: true }));
  assert.deepEqual(forced, { removedWorkspaceIds: ["company"] });
  assert.deepEqual(company.calls[1], { serverId: COMPANY.serverId, projectId: "proj_1", force: true });
});

test("R222-R1 M01: a structured blocked result returns to the caller unchanged and never fails over to a relay or retries", async () => {
  const company = makeExecutor(COMPANY, "company");
  const laptop = makeExecutor(LAPTOP, "laptop");
  const blocked = {
    ok: false,
    status: "blocked",
    code: "RWS_PROJECT_REMOVE_BLOCKED",
    message: "目标主机阻止了项目移除，请查看警告后决定是否强制移除。",
    warnings: [{ workspaceId: "ws_1", message: "仍有 2 个代理正在运行。", code: "agents.running" }],
  };
  company.behaveWith(async () => blocked);
  const hooks = trackingHooks();
  const result = await executeProjectRemoval(
    baseOptions([company, laptop], [COMPANY, LAPTOP, { serverId: "srv_target", status: "online" }], hooks),
  );
  assert.deepEqual(result, blocked);
  assert.equal(company.calls.length, 1);
  assert.equal(laptop.calls.length, 0, "a blocked answer is final for the round; relays are not contacted");
  assert.deepEqual(hooks.retries, []);
  assert.deepEqual(hooks.sleeps, []);
});
