import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs, { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { formatProjectRemovalError, shouldFailoverToNextCandidate } from "../client/project-removal.ts";
import { DEFAULT_REMOVE_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, removeProjectOnHost } from "../server/project-remover.ts";
import * as removerModule from "../server/project-remover.ts";
import {
  REMOVAL_ERROR_CODES,
  RemovalError,
  removalCodeFromMessage,
  removalErrorCodeOf,
  stripRemovalCode,
  toRemovalError,
} from "../shared/removal-errors.ts";

const CREDENTIAL = "A".repeat(42) + "_";
/** D146-N: saved before any test enables mock timers, for real I/O delays. */
const realSetTimeout = globalThis.setTimeout;
/** Real-time limit for helpers that wait for un-mocked disk I/O (performance.now is unmocked). */
const REAL_IO_TIMEOUT_MS = 30_000;

/** Minimal stand-in for the browser WebSocket that talks to a scripted daemon. */
class FakeDaemonSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instance = null;
  static instances = new Set();
  static abortPending = false;
  constructor(url) {
    this.url = url;
    this.readyState = FakeDaemonSocket.CONNECTING;
    this.sent = [];
    this.listeners = new Map();
    this.cleanupAborted = false;
    FakeDaemonSocket.instance = this;
    FakeDaemonSocket.instances.add(this);
    if (FakeDaemonSocket.abortPending) {
      // A previous drive timed out; a late completion must not keep the test alive.
      realSetTimeout(() => this.abortForTestCleanup(), 0);
      return;
    }
    // A real socket connects asynchronously, after the caller attached its listeners.
    setTimeout(() => {
      if (this.readyState !== FakeDaemonSocket.CONNECTING) return;
      this.readyState = FakeDaemonSocket.OPEN;
      this.emit("open", {});
    }, 0);
  }
  addEventListener(type, listener) {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }
  removeEventListener(type, listener) {
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(type, list.filter((item) => item !== listener));
  }
  emit(type, event) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }
  /** Delivers one daemon envelope to the client. */
  push(envelope) {
    this.emit("message", { data: JSON.stringify(envelope) });
  }
  send(raw) {
    const envelope = JSON.parse(raw);
    this.sent.push(envelope);
    this.onSend?.(envelope, this);
  }
  close() {
    this.readyState = 3;
  }
  /** D146-N failure cleanup: notify pending readers once and stop the fake socket. */
  abortForTestCleanup() {
    if (this.cleanupAborted) return;
    this.cleanupAborted = true;
    this.readyState = FakeDaemonSocket.CLOSED;
    this.emit("close", { reason: "test wait timed out; cleanup" });
  }
}

const session = (type, payload) => ({ type: "session", message: { type, payload } });
const serverInfo = (serverId) => session("status", { status: "server_info", serverId });

/**
 * A daemon with a local server id and optional hooks: `remove` answers the
 * local removal, `routeOpen` answers the route request, `inner` handles frames
 * sent through an open route. A hook that returns nothing stays silent.
 */
function scriptDaemon({ serverId, remove, routeOpen, inner, hello }) {
  FakeDaemonSocket.prototype.onSend = function onSend(envelope) {
    const message = envelope.message;
    if (envelope.type === "hello") {
      const reply = hello ? hello(envelope, this) : serverInfo(serverId);
      if (reply) this.push(reply);
      return;
    }
    if (message?.type === "project.remove.request" && remove) {
      const reply = remove(message, this);
      if (reply) this.push(reply);
      return;
    }
    if (message?.type === "hosts.route.open.request" && routeOpen) {
      const reply = routeOpen(message, this);
      if (reply) this.push(reply);
      return;
    }
    if (message?.type === "hosts.route.frame.request" && inner) {
      const frame = JSON.parse(message.data);
      const reply = inner(frame, this);
      if (reply) this.push(session("hosts.route.frame", { subscriptionId: message.routeId, data: JSON.stringify(reply) }));
    }
  };
}

function setup(t, { pid = { listen: "127.0.0.1:6767", serverId: "srv_local" }, credential = CREDENTIAL } = {}) {
  const home = mkdtempSync(join(tmpdir(), "rws-remover-"));
  if (pid) writeFileSync(join(home, "paseo.pid"), JSON.stringify(pid));
  if (credential !== null) writeFileSync(join(home, "local-credential"), credential);
  const original = globalThis.WebSocket;
  globalThis.WebSocket = FakeDaemonSocket;
  FakeDaemonSocket.instance = null;
  FakeDaemonSocket.instances.clear();
  FakeDaemonSocket.abortPending = false;
  FakeDaemonSocket.prototype.onSend = undefined;
  t.after(() => {
    globalThis.WebSocket = original;
    rmSync(home, { recursive: true, force: true });
  });
  // Real-clock budget for the happy/rejection/close paths: generous enough that
  // parallel-suite disk I/O can never fake a pre-send timeout (aligned with
  // project-remover-ipc.test.mjs). Timeout semantics are proven on mock clocks.
  return { serverId: "srv_local", home, run: (options) => removeProjectOnHost({ paseoHome: home, timeoutMs: 8_000, ...options }) };
}

const codeOf = (error) => error.code ?? removalCodeFromMessage(error.message);

// ---------------------------------------------------------------------------
// The code contract shared by server and client
// ---------------------------------------------------------------------------

test("every server code maps to one failover decision, regardless of wording", () => {
  const direct = {
    RWS_INVALID_INPUT: false,
    RWS_LOCAL_DAEMON_UNAVAILABLE: true,
    RWS_ROUTE_UNAVAILABLE: false,
    RWS_RESPONSE_TIMEOUT: false,
    RWS_TARGET_REJECTED: false,
  };
  const relay = { ...direct, RWS_ROUTE_UNAVAILABLE: true };
  assert.deepEqual([...REMOVAL_ERROR_CODES].sort(), Object.keys(direct).sort());
  for (const code of REMOVAL_ERROR_CODES) {
    const error = new RemovalError(code, "任意文案");
    assert.equal(shouldFailoverToNextCandidate(error, true), direct[code], `${code} (direct)`);
    assert.equal(shouldFailoverToNextCandidate(error, false), relay[code], `${code} (relay)`);
  }
});

test("a code is read through the RPC wrapper and its cause chain", () => {
  const coded = new RemovalError("RWS_ROUTE_UNAVAILABLE", "无法路由");
  const wrapped = new Error("RPC failed", { cause: new Error("transport", { cause: coded }) });
  assert.equal(removalErrorCodeOf(wrapped), "RWS_ROUTE_UNAVAILABLE");
  assert.equal(shouldFailoverToNextCandidate(wrapped, false), true);
  assert.equal(removalErrorCodeOf("plain [RWS_TARGET_REJECTED] text"), "RWS_TARGET_REJECTED");
  assert.equal(removalErrorCodeOf({ code: "RWS_RESPONSE_TIMEOUT" }), "RWS_RESPONSE_TIMEOUT");
  assert.equal(removalErrorCodeOf({ code: "ECONNREFUSED" }), null, "unrelated codes are ignored");
  const cyclic = new Error("a");
  cyclic.cause = cyclic;
  assert.equal(removalErrorCodeOf(cyclic), null);
});

test("a code wins over route-flavoured wording", () => {
  // The wording looks like a relay route failure; the code says the target answered.
  const error = new RemovalError("RWS_TARGET_REJECTED", "目标主机 srv_x 移除项目失败：无法路由到目标主机");
  assert.equal(shouldFailoverToNextCandidate(error, false), false);
});

test("uncoded server prose never fails over; transport drops are unknown; pre-connection executor failures fail over", () => {
  // Since v0.7.2 the LEGACY_* Chinese text fallbacks are removed: an uncoded
  // message (e.g. from a downgraded pre-0.7.1 server) is an unknown failure —
  // no failover, no resend, which is the conservative direction.
  assert.equal(shouldFailoverToNextCandidate(new Error("无法路由到目标主机 srv_x"), false), false);
  assert.equal(shouldFailoverToNextCandidate(new Error("无法路由到目标主机 srv_x"), true), false);
  assert.equal(shouldFailoverToNextCandidate(new Error("本机 Paseo daemon local-credential 凭据格式无效"), true), false);
  assert.equal(shouldFailoverToNextCandidate(new Error("等待目标主机 srv_x 移除项目响应超时"), false), false);
  assert.equal(shouldFailoverToNextCandidate(new Error("本机拒绝移除该项目"), true), false);
  assert.equal(shouldFailoverToNextCandidate(new Error("something else"), true), false);
  // G3-03: a transport disconnect means the request may already have been sent and applied —
  // an unknown outcome, never failover-resend an irreversible removal.
  assert.equal(shouldFailoverToNextCandidate(new Error("Transport not connected"), true), false);
  assert.equal(shouldFailoverToNextCandidate(new Error("Transport not connected"), false), false);
  const lost = new Error("connection lost");
  lost.code = "DAEMON_CONNECTION_LOST";
  assert.equal(shouldFailoverToNextCandidate(lost, true), false);
  // Pre-connection executor-unavailable signals (the handler never ran, nothing was sent) fail over.
  assert.equal(shouldFailoverToNextCandidate(new Error("Plugin has stopped"), false), true);
  assert.equal(shouldFailoverToNextCandidate(new Error("Paseo host is disconnected: srv_x"), false), true);
});

test("RemovalError messages carry the code and helpers round-trip it", () => {
  const error = new RemovalError("RWS_RESPONSE_TIMEOUT", "等待本机移除项目响应超时");
  assert.equal(error.message, "[RWS_RESPONSE_TIMEOUT] 等待本机移除项目响应超时");
  assert.equal(error.name, "RemovalError");
  assert.equal(stripRemovalCode(error.message), "等待本机移除项目响应超时");
  assert.equal(removalCodeFromMessage("wrapped: [RWS_LOCAL_DAEMON_UNAVAILABLE] x"), "RWS_LOCAL_DAEMON_UNAVAILABLE");
  const wrapped = toRemovalError("RWS_LOCAL_DAEMON_UNAVAILABLE", new Error("ENOENT: no such file, open 'paseo.pid'"));
  assert.equal(wrapped.code, "RWS_LOCAL_DAEMON_UNAVAILABLE");
  assert.match(wrapped.message, /ENOENT/);
  const rewrapped = toRemovalError("RWS_LOCAL_DAEMON_UNAVAILABLE", new RemovalError("RWS_TARGET_REJECTED", "no"));
  assert.equal(rewrapped.code, "RWS_TARGET_REJECTED", "an existing code is never replaced");
  assert.equal(rewrapped.message, "[RWS_TARGET_REJECTED] no", "and the code is not duplicated");
});

test("server failures are shown to the user without the code prefix", () => {
  const shown = formatProjectRemovalError(new RemovalError("RWS_TARGET_REJECTED", "Project not found"), {
    hostOnline: true,
    hosts: [],
  });
  assert.equal(shown, "Project not found");
});

// ---------------------------------------------------------------------------
// removeProjectOnHost against a scripted daemon
// ---------------------------------------------------------------------------

test("a local removal handshakes without legacy auth, removes, and closes the socket", async (t) => {
  const { run, serverId } = setup(t);
  scriptDaemon({
    serverId,
    remove: (message) => session("project.remove.response", { requestId: message.requestId, accepted: true, removedWorkspaceIds: ["ws_1"] }),
  });
  const result = await run({ serverId, projectId: "proj_1" });
  assert.deepEqual(result, { removedWorkspaceIds: ["ws_1"] });
  const socket = FakeDaemonSocket.instance;
  assert.match(socket.url, /^ws:\/\/127\.0\.0\.1:6767\/ws$/);
  assert.deepEqual(socket.sent.map((envelope) => envelope.type === "hello" ? "hello" : envelope.message.type), ["hello", "project.remove.request"]);
  assert.equal(socket.sent[0].auth, undefined);
  assert.equal(socket.sent[1].message.projectId, "proj_1");
  assert.equal(socket.readyState, 3, "the socket is closed afterwards");
});

test("a blank target or project is refused before anything is sent", async (t) => {
  const { run, serverId } = setup(t);
  await assert.rejects(run({ serverId: "  ", projectId: "proj_1" }), (error) => codeOf(error) === "RWS_INVALID_INPUT");
  assert.equal(FakeDaemonSocket.instance, null);
  assert.equal(shouldFailoverToNextCandidate(new RemovalError("RWS_INVALID_INPUT", "x"), false), false);
});

test("a refusal from the local daemon is a final target rejection", async (t) => {
  const { run, serverId } = setup(t);
  scriptDaemon({ serverId, remove: (message) => session("error", { requestId: message.requestId, message: "Project not found" }) });
  await assert.rejects(run({ serverId, projectId: "proj_gone" }), (error) => {
    assert.equal(codeOf(error), "RWS_TARGET_REJECTED");
    assert.match(error.message, /Project not found/);
    return true;
  });
});

test("an unaccepted local response is a final target rejection", async (t) => {
  const { run, serverId } = setup(t);
  scriptDaemon({ serverId, remove: (message) => session("project.remove.response", { requestId: message.requestId, accepted: false, error: "busy" }) });
  await assert.rejects(run({ serverId, projectId: "proj_1" }), (error) => codeOf(error) === "RWS_TARGET_REJECTED" && /busy/.test(error.message));
});

test("a silent local daemon after the request is a response timeout, never a failover", async (t) => {
  // Deterministic mock clock (mockRemoval mocks setTimeout AND Date): the silent
  // daemon produces RWS_RESPONSE_TIMEOUT without any real-clock wait or race.
  const { promise, outcome } = mockRemoval(t, { timeoutMs: 5000 });
  // setup() inside mockRemoval resets the send hook, so script the daemon AFTER it.
  scriptDaemon({ serverId: "srv_local", remove: () => undefined });
  assert.ok(await driveUntil(t, localRemoveSent), "the remove request must reach the wire");
  t.mock.timers.tick(5000);
  await flush();
  await promise;
  assert.ok(outcome().error);
  assert.equal(codeOf(outcome().error), "RWS_RESPONSE_TIMEOUT");
  assert.equal(shouldFailoverToNextCandidate(outcome().error, true), false, "the request may already have been applied");
  assert.equal(countLocalRemoveRequests(), 1, "the request is never resent");
});

test("a missing daemon pid file is a local daemon failure that may fail over", async (t) => {
  const { run, serverId } = setup(t, { pid: null });
  await assert.rejects(run({ serverId, projectId: "proj_1" }), (error) => {
    assert.equal(codeOf(error), "RWS_LOCAL_DAEMON_UNAVAILABLE");
    assert.equal(shouldFailoverToNextCandidate(error, true), true);
    return true;
  });
});

test("an empty listen address is a local daemon failure", async (t) => {
  const { run, serverId } = setup(t, { pid: { listen: "   " } });
  await assert.rejects(run({ serverId, projectId: "proj_1" }), (error) => codeOf(error) === "RWS_LOCAL_DAEMON_UNAVAILABLE");
});

test("a non-loopback listen refuses before dialing or sending the credential", async (t) => {
  // Paseo 0.21 rejects localCredential on a non-loopback address; opening the
  // socket first would turn this into an opaque handshake refusal.
  const { run, serverId } = setup(t, { pid: { listen: "192.168.1.20:6767", serverId: "srv_local" } });
  await assert.rejects(run({ serverId, projectId: "proj_1" }), (error) => {
    assert.equal(codeOf(error), "RWS_LOCAL_DAEMON_UNAVAILABLE");
    assert.match(error.message, /192\.168\.1\.20:6767/);
    assert.match(error.message, /环回|IPC/);
    assert.equal(shouldFailoverToNextCandidate(error, true), true, "another executor may still route to the target");
    return true;
  });
  assert.equal(FakeDaemonSocket.instance, null, "no socket is opened against a non-loopback daemon");
});

test("a rejected local handshake is a local daemon failure", async (t) => {
  const { run, serverId } = setup(t);
  scriptDaemon({ serverId, hello: () => ({ type: "hello.rejected", reason: "bad_credential" }) });
  await assert.rejects(run({ serverId, projectId: "proj_1" }), (error) => {
    assert.equal(codeOf(error), "RWS_LOCAL_DAEMON_UNAVAILABLE");
    assert.match(error.message, /bad_credential/);
    return true;
  });
});

test("token JSON fields never leak into an error message", async (t) => {
  const { run, serverId } = setup(t);
  scriptDaemon({ serverId, remove: (message) => session("error", { requestId: message.requestId, message: `rejected {"token":"${CREDENTIAL}"}` }) });
  await assert.rejects(run({ serverId, projectId: "proj_1" }), (error) => {
    assert.ok(!error.message.includes(CREDENTIAL));
    assert.match(error.message, /"token":"\[REDACTED\]"/);
    return true;
  });
});

// --- Routed removal ---------------------------------------------------------

const routed = {
  routeOpen: (message) => session("hosts.route.open.response", { requestId: message.requestId, routeId: "route-1" }),
  inner: (frame) => {
    if (frame.type === "hello") return serverInfo("srv_target");
    if (frame.message?.type === "project.remove.request") {
      return session("project.remove.response", { requestId: frame.message.requestId, accepted: true, removedWorkspaceIds: ["ws_9"] });
    }
    return undefined;
  },
};

test("a remote removal opens a route, handshakes inside it, removes, and closes the route", async (t) => {
  const { run, serverId } = setup(t);
  scriptDaemon({ serverId, ...routed });
  const result = await run({ serverId: "srv_target", projectId: "proj_1" });
  assert.deepEqual(result, { removedWorkspaceIds: ["ws_9"] });
  const types = FakeDaemonSocket.instance.sent.map((envelope) => envelope.type === "hello" ? "hello" : envelope.message.type);
  assert.deepEqual(types, [
    "hello",
    "hosts.route.open.request",
    "hosts.route.frame.request",
    "hosts.route.frame.request",
    "hosts.route.close.request",
  ]);
  const innerHello = JSON.parse(FakeDaemonSocket.instance.sent[2].message.data);
  assert.equal(innerHello.auth, undefined, "the local credential is never forwarded into the route");
  assert.equal(FakeDaemonSocket.instance.sent[1].message.serverId, "srv_target");
});

test("a route that cannot be opened is a relay-only failure", async (t) => {
  const { run, serverId } = setup(t);
  scriptDaemon({ serverId, ...routed, routeOpen: (message) => session("error", { requestId: message.requestId, message: "host_offline" }) });
  await assert.rejects(run({ serverId: "srv_target", projectId: "proj_1" }), (error) => {
    assert.equal(codeOf(error), "RWS_ROUTE_UNAVAILABLE");
    assert.match(error.message, /host_offline/);
    assert.equal(shouldFailoverToNextCandidate(error, false), true, "a relay may try the next executor");
    return true;
  });
  assert.equal(FakeDaemonSocket.instance.sent.at(-1).message.type, "hosts.route.open.request", "nothing is sent through a closed route");
});

test("an inner handshake that never answers is a route failure", async (t) => {
  const { home } = setup(t);
  // Mock Date as well as setTimeout so the absolute deadlines advance with the
  // mock clock; the silent inner hello fails deterministically at the 5 s budget.
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let outcome = null;
  const promise = removeProjectOnHost({ serverId: "srv_target", projectId: "proj_1", paseoHome: home, timeoutMs: 5000 }).then(
    (value) => { outcome = { value }; },
    (error) => { outcome = { error }; },
  );
  scriptDaemon({ serverId: "srv_local", ...routed, inner: () => undefined });
  assert.ok(await driveUntil(t, innerHelloSent), "the inner hello must reach the wire");
  t.mock.timers.tick(5000);
  await flush();
  await promise;
  assert.ok(outcome.error);
  assert.equal(codeOf(outcome.error), "RWS_ROUTE_UNAVAILABLE");
});

test("a rejection from the remote target is final", async (t) => {
  const { run, serverId } = setup(t);
  scriptDaemon({ serverId, ...routed, inner: (frame) => {
    if (frame.type === "hello") return serverInfo("srv_target");
    return session("error", { requestId: frame.message.requestId, message: "Project not found" });
  } });
  await assert.rejects(run({ serverId: "srv_target", projectId: "proj_gone" }), (error) => {
    assert.equal(codeOf(error), "RWS_TARGET_REJECTED");
    assert.equal(shouldFailoverToNextCandidate(error, false), false);
    return true;
  });
});

test("a route that closes after the request was sent reports an unknown outcome", async (t) => {
  const { run, serverId } = setup(t);
  scriptDaemon({ serverId, ...routed, inner: (frame, socket) => {
    if (frame.type === "hello") return serverInfo("srv_target");
    queueMicrotask(() => socket.push(session("hosts.route.closed", { routeId: "route-1", message: "target went away" })));
    return undefined;
  } });
  await assert.rejects(run({ serverId: "srv_target", projectId: "proj_1" }), (error) => {
    assert.equal(codeOf(error), "RWS_RESPONSE_TIMEOUT", "not a route failure: the request already left");
    assert.match(error.message, /结果未知/);
    assert.match(error.message, /target went away/);
    assert.equal(shouldFailoverToNextCandidate(error, false), false, "never resend a request with an unknown outcome");
    return true;
  });
});

test("a socket that closes after the request was sent reports an unknown outcome", async (t) => {
  const { run, serverId } = setup(t);
  scriptDaemon({ serverId, remove: (message, socket) => {
    queueMicrotask(() => socket.emit("close", { reason: "shutdown" }));
    return undefined;
  } });
  await assert.rejects(run({ serverId, projectId: "proj_1" }), (error) => {
    assert.equal(codeOf(error), "RWS_RESPONSE_TIMEOUT");
    assert.match(error.message, /结果未知/);
    assert.match(error.message, /连接已关闭（shutdown）/);
    return true;
  });
});

test("a socket that closes during the local handshake is a local daemon failure", async (t) => {
  const { run, serverId } = setup(t);
  scriptDaemon({ serverId, hello: (envelope, socket) => {
    queueMicrotask(() => socket.emit("close", { reason: "restart" }));
    return undefined;
  } });
  await assert.rejects(run({ serverId, projectId: "proj_1" }), (error) => {
    assert.equal(codeOf(error), "RWS_LOCAL_DAEMON_UNAVAILABLE", "nothing was sent yet, so another executor may try");
    return true;
  });
});

// --- A2-RWS-3 / RWS-1: separated default timeouts ----------------------------
// Handshake/routing keep DEFAULT_TIMEOUT_MS (5 s); only the project.remove
// response wait gets DEFAULT_REMOVE_TIMEOUT_MS (22 s). Both stay strictly under
// the host's 30s invoke RPC cap (5 + 22 = 27 <= 28). An explicit timeoutMs
// overrides BOTH phases. Mock timers prove the boundaries without real waits;
// every scenario also asserts the request is never resent.

const flush = async (turns = 8) => {
  for (let i = 0; i < turns; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

/**
 * Under mock timers the production flow still does REAL async I/O (paseo.pid /
 * credential reads), which only progresses when the loop is driven. Alternate
 * setImmediate turns with tick(0) — firing due timers (the delay-0 socket open)
 * WITHOUT advancing the mock clock, so the 15 s / 45 s budgets under test can
 * never elapse while driving.
 *
 * D146-N: the wait is bounded by REAL elapsed time (30 s) on performance.now(),
 * which Node's mock timers (setTimeout + Date only) do not control. A fixed
 * 2000-setImmediate step budget ran out in ~12 ms here and mis-failed whenever
 * the mechanical disk took longer than that to serve paseo.pid / credential I/O.
 * The loop body and return contract are unchanged. On timeout, pending fake
 * sockets/timers are cleaned up so a failed assertion cannot hang the process.
 */
async function driveUntil(t, predicate, timeoutMs = REAL_IO_TIMEOUT_MS) {
  const deadline = performance.now() + timeoutMs;
  for (;;) {
    if (predicate()) return true;
    if (performance.now() >= deadline) break;
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(0);
  }
  cleanupTimedOutDrive(t);
  return predicate();
}

/**
 * D146-N: a failed/timed-out drive must not leave mocked timers or a pending
 * fake socket keeping the worker alive. Close every fake socket (pending readers
 * reject and the production finally-block runs), abort any late socket from the
 * abandoned operation, and restore the real timers.
 */
function cleanupTimedOutDrive(t) {
  FakeDaemonSocket.abortPending = true;
  for (const socket of FakeDaemonSocket.instances) socket.abortForTestCleanup();
  try {
    t.mock.timers.reset();
  } catch {
    // Mock timers were not enabled for this test; nothing to restore.
  }
}

const localRemoveSent = () =>
  FakeDaemonSocket.instance?.sent.some((envelope) => envelope.message?.type === "project.remove.request") ?? false;

/** Starts a removal with mock timers and settles the outcome without unhandled rejections. */
function mockRemoval(t, options) {
  const { home, serverId } = setup(t);
  // Mock Date alongside setTimeout so Date.now()-based absolute deadlines
  // (RWS-F1 overall budget, RWS-2 wait deadline) advance with the mock clock.
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let outcome = null;
  const promise = removeProjectOnHost({ serverId, projectId: "proj_1", paseoHome: home, ...options }).then(
    (value) => { outcome = { value }; },
    (error) => { outcome = { error }; },
  );
  return { home, serverId, promise, outcome: () => outcome };
}

const countLocalRemoveRequests = () =>
  FakeDaemonSocket.instance.sent.filter((envelope) => envelope.message?.type === "project.remove.request").length;

const countRoutedRemoveRequests = () =>
  (FakeDaemonSocket.instance?.sent ?? []).filter((envelope) => {
    if (envelope.message?.type !== "hosts.route.frame.request") return false;
    return JSON.parse(envelope.message.data).message?.type === "project.remove.request";
  }).length;

const innerHelloSent = () =>
  (FakeDaemonSocket.instance?.sent ?? []).some((envelope) => {
    if (envelope.message?.type !== "hosts.route.frame.request") return false;
    return JSON.parse(envelope.message.data).type === "hello";
  });

test("A2-RWS-3 / RWS-1: default constants stay 5 s handshake / 22 s remove-response (under the host 30s cap)", () => {
  assert.equal(DEFAULT_TIMEOUT_MS, 5_000);
  assert.equal(DEFAULT_REMOVE_TIMEOUT_MS, 22_000);
});

test("A2-RWS-3: a local remove response may arrive after the 5 s handshake budget", async (t) => {
  const { promise, outcome } = mockRemoval(t, {});
  // setup() inside mockRemoval resets the send hook, so script the daemon AFTER it.
  scriptDaemon({ serverId: "srv_local", remove: () => undefined });
  assert.ok(await driveUntil(t, localRemoveSent), "the remove request must reach the wire");
  t.mock.timers.tick(DEFAULT_TIMEOUT_MS); // the old single default would have timed out here
  await flush();
  assert.equal(outcome(), null, "the remove-response wait must outlive the handshake budget");
  const socket = FakeDaemonSocket.instance;
  const removeRequest = socket.sent.find((envelope) => envelope.message?.type === "project.remove.request");
  socket.push(session("project.remove.response", { requestId: removeRequest.message.requestId, accepted: true, removedWorkspaceIds: ["ws_late"] }));
  await promise;
  assert.deepEqual(outcome().value, { removedWorkspaceIds: ["ws_late"] });
  assert.equal(countLocalRemoveRequests(), 1, "the request is never resent");
});

test("A2-RWS-3 / RWS-1: the default local remove-response wait ends at 22 s as an unknown outcome", async (t) => {
  const { promise, outcome } = mockRemoval(t, {});
  scriptDaemon({ serverId: "srv_local", remove: () => undefined });
  assert.ok(await driveUntil(t, localRemoveSent));
  t.mock.timers.tick(DEFAULT_TIMEOUT_MS);
  await flush();
  assert.equal(outcome(), null);
  t.mock.timers.tick(DEFAULT_REMOVE_TIMEOUT_MS - DEFAULT_TIMEOUT_MS);
  await flush();
  await promise;
  assert.ok(outcome().error);
  assert.equal(codeOf(outcome().error), "RWS_RESPONSE_TIMEOUT");
  assert.equal(shouldFailoverToNextCandidate(outcome().error, true), false, "unknown outcome: never resend");
  assert.equal(countLocalRemoveRequests(), 1);
});

// D146-N (dispatch 146 rework): adversarial real-I/O delay. The old fixed
// 2000-setImmediate driveUntil budget ran out in ~12 ms and returned false while
// paseo.pid was still being read; the real monotonic 30 s cap waits it out.
test("D146-N: driveUntil waits for a slow real paseo.pid read beyond the old 2000-turn budget", async (t) => {
  const originalReadFile = fs.promises.readFile;
  const PID_READ_DELAY_MS = 150;
  let delayedPidReads = 0;
  fs.promises.readFile = async function delayedReadFile(path, ...args) {
    if (String(path).endsWith("paseo.pid")) {
      delayedPidReads += 1;
      await new Promise((resolve) => realSetTimeout(resolve, PID_READ_DELAY_MS));
    }
    return originalReadFile.call(fs.promises, path, ...args);
  };
  syncBuiltinESMExports();
  t.after(() => {
    fs.promises.readFile = originalReadFile;
    syncBuiltinESMExports();
  });

  const { promise, outcome } = mockRemoval(t, {});
  scriptDaemon({ serverId: "srv_local", remove: () => undefined });
  const started = performance.now();
  assert.ok(await driveUntil(t, localRemoveSent), "the remove request must reach the wire despite delayed real paseo.pid I/O");
  const waitedMs = performance.now() - started;
  assert.equal(delayedPidReads, 1, "the adversarial delay really wrapped the paseo.pid read");
  assert.ok(waitedMs >= PID_READ_DELAY_MS, `driveUntil must have waited for the real I/O (waited ${waitedMs.toFixed(1)} ms)`);
  t.mock.timers.tick(DEFAULT_TIMEOUT_MS);
  await flush();
  assert.equal(outcome(), null, "the remove-response wait must outlive the handshake budget");
  t.mock.timers.tick(DEFAULT_REMOVE_TIMEOUT_MS - DEFAULT_TIMEOUT_MS);
  await flush();
  await promise;
  assert.ok(outcome().error);
  assert.equal(codeOf(outcome().error), "RWS_RESPONSE_TIMEOUT");
  assert.equal(shouldFailoverToNextCandidate(outcome().error, true), false, "unknown outcome: never resend");
  assert.equal(countLocalRemoveRequests(), 1);
});

test("D146-N: a real-time timeout in driveUntil cleans pending sockets and timers so the hung call settles", async (t) => {
  const { promise, outcome } = mockRemoval(t, {});
  scriptDaemon({ serverId: "srv_local", remove: () => undefined });
  assert.equal(await driveUntil(t, () => false, 80), false, "an unmet predicate returns false at the real-time cap");
  await promise;
  assert.ok(outcome()?.error, "cleanup closed the pending socket/readers so the abandoned removal settled instead of hanging");
});

test("A2-RWS-3: the local handshake still fails fast at the 5 s default", async (t) => {
  const { promise, outcome } = mockRemoval(t, {});
  scriptDaemon({ serverId: "srv_local", hello: () => undefined });
  assert.ok(await driveUntil(t, () => FakeDaemonSocket.instance?.sent.some((envelope) => envelope.type === "hello") ?? false));
  t.mock.timers.tick(DEFAULT_TIMEOUT_MS);
  await flush();
  await promise;
  assert.ok(outcome().error);
  assert.equal(codeOf(outcome().error), "RWS_LOCAL_DAEMON_UNAVAILABLE");
  assert.match(outcome().error.message, /握手超时/);
  assert.equal(countLocalRemoveRequests(), 0, "nothing is sent before the handshake completes");
});

test("A2-RWS-3: an explicit timeoutMs still overrides the remove-response wait", async (t) => {
  const { promise, outcome } = mockRemoval(t, { timeoutMs: 5000 });
  scriptDaemon({ serverId: "srv_local", remove: () => undefined });
  assert.ok(await driveUntil(t, localRemoveSent));
  t.mock.timers.tick(5000);
  await flush();
  await promise;
  assert.ok(outcome().error);
  assert.equal(codeOf(outcome().error), "RWS_RESPONSE_TIMEOUT");
  assert.equal(countLocalRemoveRequests(), 1);
});

test("A2-RWS-3 / RWS-1: a routed remove response gets the 22 s default while route phases stay at 5 s", async (t) => {
  const { promise, outcome } = mockRemoval(t, { serverId: "srv_target" });
  scriptDaemon({
    serverId: "srv_local",
    ...routed,
    inner: (frame) => {
      if (frame.type === "hello") return serverInfo("srv_target");
      return undefined; // silent remove response inside the route
    },
  });
  assert.ok(await driveUntil(t, () => countRoutedRemoveRequests() >= 1), "the routed remove request must reach the wire");
  t.mock.timers.tick(DEFAULT_TIMEOUT_MS); // route open + inner handshake already answered; wait survives
  await flush();
  assert.equal(outcome(), null, "the routed remove-response wait must outlive the route/handshake budget");
  t.mock.timers.tick(DEFAULT_REMOVE_TIMEOUT_MS - DEFAULT_TIMEOUT_MS);
  await flush();
  await promise;
  assert.ok(outcome().error);
  assert.equal(codeOf(outcome().error), "RWS_RESPONSE_TIMEOUT");
  assert.equal(shouldFailoverToNextCandidate(outcome().error, false), false, "unknown outcome: never resend through another executor");
  assert.equal(countRoutedRemoveRequests(), 1);
});

// ---------------------------------------------------------------------------
// RWS-1 / RWS-2 / RWS-3 (dispatch 100-D): worst-timing adversarial regressions.
// Each runs RED on the pre-fix code and must stay GREEN afterwards. They build
// the real worst-case timing (host 30s cap race, continuous irrelevant route
// frames, and a socket that dies in the narrow window between handshake and
// send) rather than an idealized happy path.
// ---------------------------------------------------------------------------

test("RWS-1: the default remove-response budget returns a structured timeout before the host 30s RPC cap", async (t) => {
  // The host rejects an invoke RPC at 30s with a bare "Plugin RPC timed out" and
  // never cancels the handler, so the plugin's structured RWS_RESPONSE_TIMEOUT
  // must win first. connect/handshake + remove must fit strictly under the cap.
  assert.ok(DEFAULT_TIMEOUT_MS + DEFAULT_REMOVE_TIMEOUT_MS <= 28_000, "handshake + remove budget must fit <= 28s");
  assert.ok(DEFAULT_REMOVE_TIMEOUT_MS < 30_000, "remove budget must stay under the host 30s cap");
  const { promise, outcome } = mockRemoval(t, {});
  scriptDaemon({ serverId: "srv_local", remove: () => undefined });
  assert.ok(await driveUntil(t, localRemoveSent));
  t.mock.timers.tick(28_000); // still inside the host 30s cap
  await flush();
  const settled = outcome();
  assert.ok(settled, "a structured timeout must already be returned before the host 30s cap");
  assert.equal(codeOf(settled.error), "RWS_RESPONSE_TIMEOUT");
  assert.equal(shouldFailoverToNextCandidate(settled.error, true), false, "unknown outcome: never resend");
  assert.equal(countLocalRemoveRequests(), 1);
  await promise;
});

test("RWS-2: continuous irrelevant route frames never extend the absolute remove-response deadline", async (t) => {
  const { home } = setup(t);
  // Mock Date as well as setTimeout so the production absolute deadline
  // (Date.now() + removeTimeoutMs) advances with the mock clock.
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let outcome = null;
  const promise = removeProjectOnHost({ serverId: "srv_target", projectId: "proj_1", paseoHome: home, timeoutMs: 1000 }).then(
    (value) => { outcome = { value }; },
    (error) => { outcome = { error }; },
  );
  scriptDaemon({
    serverId: "srv_local",
    ...routed,
    inner: (frame) => {
      if (frame.type === "hello") return serverInfo("srv_target");
      return undefined; // the remove response never arrives
    },
  });
  assert.ok(await driveUntil(t, () => countRoutedRemoveRequests() >= 1), "the routed remove request must reach the wire");
  const socket = FakeDaemonSocket.instance;
  const irrelevantFrame = () => socket.push(session("hosts.route.frame", {
    subscriptionId: "route-1",
    data: JSON.stringify(session("status", { status: "server_info", serverId: "srv_target" })),
  }));
  // Irrelevant frames keep arriving every 600ms (< the 1000ms budget), well past the budget.
  for (let i = 0; i < 6; i += 1) {
    t.mock.timers.tick(600);
    irrelevantFrame();
    await flush();
  }
  const settled = outcome;
  assert.ok(settled, "the absolute deadline must fire despite continuous irrelevant frames");
  assert.equal(codeOf(settled.error), "RWS_RESPONSE_TIMEOUT");
  assert.equal(shouldFailoverToNextCandidate(settled.error, false), false, "unknown outcome: never resend");
  assert.equal(countRoutedRemoveRequests(), 1);
  await promise;
});

test("RWS-3: a socket that throws while sending the local remove request is a pre-send failure that fails over", async (t) => {
  const { run, serverId } = setup(t);
  scriptDaemon({ serverId, remove: () => undefined });
  const origSend = FakeDaemonSocket.prototype.send;
  FakeDaemonSocket.prototype.send = function send(raw) {
    const envelope = JSON.parse(raw);
    if (envelope.message?.type === "project.remove.request") {
      throw new Error("WebSocket is not open: readyState 3 (CLOSED)");
    }
    return origSend.call(this, raw);
  };
  t.after(() => { FakeDaemonSocket.prototype.send = origSend; });
  await assert.rejects(run({ serverId, projectId: "proj_1" }), (error) => {
    assert.equal(codeOf(error), "RWS_LOCAL_DAEMON_UNAVAILABLE", "a send that never left is a local daemon failure");
    assert.equal(shouldFailoverToNextCandidate(error, true), true, "the request never left: another executor may try");
    return true;
  });
});

test("RWS-3: a socket that throws while sending the routed remove request is a pre-send failure that fails over", async (t) => {
  const { run, serverId } = setup(t);
  scriptDaemon({ serverId, ...routed, inner: (frame) => {
    if (frame.type === "hello") return serverInfo("srv_target");
    return undefined;
  } });
  const origSend = FakeDaemonSocket.prototype.send;
  FakeDaemonSocket.prototype.send = function send(raw) {
    const envelope = JSON.parse(raw);
    if (envelope.message?.type === "hosts.route.frame.request") {
      const inner = JSON.parse(envelope.message.data);
      if (inner.message?.type === "project.remove.request") {
        throw new Error("WebSocket is not open: readyState 3 (CLOSED)");
      }
    }
    return origSend.call(this, raw);
  };
  t.after(() => { FakeDaemonSocket.prototype.send = origSend; });
  await assert.rejects(run({ serverId: "srv_target", projectId: "proj_1" }), (error) => {
    assert.equal(codeOf(error), "RWS_LOCAL_DAEMON_UNAVAILABLE");
    assert.equal(shouldFailoverToNextCandidate(error, false), true, "the request never left: a relay may try the next executor");
    return true;
  });
});

// ---------------------------------------------------------------------------
// RWS-F1 (dispatch 102-B): one absolute overall deadline for the WHOLE call.
// The per-phase budgets (5s handshake / 22s remove) can stack across several
// serial phases (connect, stale-fallback connect, hello, route-open, inner
// hello, remove response) past the host's 30s invoke cap. These adversarial
// regressions build the real worst timing — slow connect + slow handshake +
// silent remove — and run RED on the pre-fix code (total > 27s / > 30s cap).
// ---------------------------------------------------------------------------

/**
 * Drives the mock clock in fixed steps while letting real async I/O (paseo.pid /
 * credential reads) progress on setImmediate turns. Returns once the outcome
 * settles or the safety ceiling is reached.
 */
async function driveClock(t, settled, { step = 100, maxMs = 50_000, timeoutMs = REAL_IO_TIMEOUT_MS } = {}) {
  const deadline = performance.now() + timeoutMs;
  for (let elapsed = 0; elapsed <= maxMs; elapsed += step) {
    // Drain microtasks/real I/O FIRST so a deadline fired by the previous tick is
    // observed at the exact mock time it fired (no extra step overshoot).
    await new Promise((resolve) => setImmediate(resolve));
    if (settled()) return true;
    if (performance.now() >= deadline) {
      cleanupTimedOutDrive(t);
      return settled();
    }
    t.mock.timers.tick(step);
  }
  await new Promise((resolve) => setImmediate(resolve));
  if (!settled()) cleanupTimedOutDrive(t);
  return settled();
}

/** Waits for the fake socket to exist WITHOUT advancing the mock clock (D146-N: real 30 s cap). */
async function waitForSocket(t, timeoutMs = REAL_IO_TIMEOUT_MS) {
  // Real paseo.pid I/O can be slow under full-suite load; turns never advance the
  // mock clock. D146-N: bound the wait by real monotonic time, not a 5000-turn
  // count (which ran out in ~21 ms on a busy mechanical disk).
  const deadline = performance.now() + timeoutMs;
  while (!FakeDaemonSocket.instance && performance.now() < deadline) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  if (!FakeDaemonSocket.instance) {
    cleanupTimedOutDrive(t);
    assert.ok(FakeDaemonSocket.instance, "the daemon socket must be constructed");
  }
  return FakeDaemonSocket.instance;
}

/**
 * Neutralizes the fake socket's delay-0 auto-open so the test controls exactly
 * when the transport connects on the mock clock (a genuinely slow connect).
 */
function scheduleSlowOpen(socket, atMs) {
  socket.readyState = FakeDaemonSocket.CLOSING; // the auto-open callback skips non-CONNECTING sockets
  setTimeout(() => {
    socket.readyState = FakeDaemonSocket.OPEN;
    socket.emit("open", {});
  }, atMs);
}

test("RWS-F1: the single overall budget is 27s, strictly under the host 30s invoke cap", () => {
  assert.equal(removerModule.DEFAULT_OVERALL_BUDGET_MS, 27_000, "the whole call shares one explicit overall budget");
  assert.ok(removerModule.DEFAULT_OVERALL_BUDGET_MS < 30_000, "the overall budget must stay strictly under the host 30s cap");
  assert.ok(DEFAULT_TIMEOUT_MS + DEFAULT_REMOVE_TIMEOUT_MS <= removerModule.DEFAULT_OVERALL_BUDGET_MS);
});

test("RWS-F1: slow connect + slow handshake + silent remove still time out within the single overall budget", async (t) => {
  const { home, serverId } = setup(t);
  // Mock Date as well so the production absolute overall deadline advances with
  // the mock clock; every phase below stays INSIDE its old per-phase budget, so
  // the pre-fix code proceeds and only the serial SUM exceeds the budget.
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  scriptDaemon({
    serverId,
    hello: (envelope, socket) => {
      setTimeout(() => socket.push(serverInfo(serverId)), 4_900); // slow handshake, under the old 5s phase budget
      return undefined;
    },
    remove: () => undefined, // the remove response never arrives
  });
  const start = Date.now();
  let outcome = null;
  const promise = removeProjectOnHost({ serverId, projectId: "proj_1", paseoHome: home }).then(
    (value) => { outcome = { value }; },
    (error) => { outcome = { error }; },
  );
  const socket = await waitForSocket(t);
  scheduleSlowOpen(socket, 4_900); // slow connect, under the old 5s phase budget
  assert.ok(await driveClock(t, () => outcome !== null), "the call must settle");
  const elapsed = Date.now() - start;
  assert.ok(elapsed <= 27_000, `the whole call must fit the 27s overall budget (took ${elapsed}ms)`);
  assert.ok(elapsed < 30_000, "the structured timeout must beat the host 30s invoke cap");
  assert.ok(outcome.error);
  assert.equal(codeOf(outcome.error), "RWS_RESPONSE_TIMEOUT");
  assert.equal(shouldFailoverToNextCandidate(outcome.error, true), false, "unknown outcome: never resend");
  assert.equal(socket.sent.filter((envelope) => envelope.message?.type === "project.remove.request").length, 1);
  await promise;
});

test("RWS-F1: a slow routed chain (route-open + inner handshake) cannot push the remove wait past the overall budget", async (t) => {
  const { home } = setup(t);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  scriptDaemon({
    serverId: "srv_local",
    routeOpen: (message, socket) => {
      setTimeout(() => socket.push(session("hosts.route.open.response", { requestId: message.requestId, routeId: "route-1" })), 4_900);
      return undefined;
    },
    inner: (frame, socket) => {
      if (frame.type === "hello") {
        setTimeout(() => socket.push(session("hosts.route.frame", {
          subscriptionId: "route-1",
          data: JSON.stringify(serverInfo("srv_target")),
        })), 4_900);
      }
      return undefined; // the routed remove response never arrives
    },
  });
  const start = Date.now();
  let outcome = null;
  const promise = removeProjectOnHost({ serverId: "srv_target", projectId: "proj_1", paseoHome: home }).then(
    (value) => { outcome = { value }; },
    (error) => { outcome = { error }; },
  );
  const socket = await waitForSocket(t);
  assert.ok(await driveClock(t, () => outcome !== null), "the routed call must settle");
  const elapsed = Date.now() - start;
  assert.ok(elapsed <= 27_000, `the whole routed call must fit the 27s overall budget (took ${elapsed}ms)`);
  assert.ok(elapsed < 30_000, "the structured timeout must beat the host 30s invoke cap");
  assert.ok(outcome.error);
  assert.equal(codeOf(outcome.error), "RWS_RESPONSE_TIMEOUT");
  assert.equal(shouldFailoverToNextCandidate(outcome.error, false), false, "unknown outcome: never resend through another executor");
  assert.equal(
    socket.sent.filter((envelope) => {
      if (envelope.message?.type !== "hosts.route.frame.request") return false;
      return JSON.parse(envelope.message.data).message?.type === "project.remove.request";
    }).length,
    1,
  );
  await promise;
});

test("RWS-F1: budget exhausted before the route-open send is a pre-send local failure that may fail over", async (t) => {
  const { home } = setup(t);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  scriptDaemon({
    serverId: "srv_local",
    hello: (envelope, socket) => {
      setTimeout(() => socket.push(serverInfo("srv_local")), 600); // consumes the rest of the explicit 1000ms budget
      return undefined;
    },
    routeOpen: () => undefined,
  });
  const start = Date.now();
  let outcome = null;
  const promise = removeProjectOnHost({ serverId: "srv_target", projectId: "proj_1", paseoHome: home, timeoutMs: 1000 }).then(
    (value) => { outcome = { value }; },
    (error) => { outcome = { error }; },
  );
  const socket = await waitForSocket(t);
  scheduleSlowOpen(socket, 400);
  assert.ok(await driveClock(t, () => outcome !== null), "the call must settle");
  const elapsed = Date.now() - start;
  assert.ok(elapsed <= 1000, `the explicit overall budget must bound the whole call (took ${elapsed}ms)`);
  assert.ok(outcome.error);
  assert.equal(codeOf(outcome.error), "RWS_LOCAL_DAEMON_UNAVAILABLE", "nothing was sent: a pre-send failure, not a route/response timeout");
  assert.equal(shouldFailoverToNextCandidate(outcome.error, false), true, "the request never left: a relay may try the next executor");
  assert.equal(
    socket.sent.some((envelope) => envelope.message?.type === "hosts.route.open.request"),
    false,
    "no route-open request may be sent once the overall budget is exhausted",
  );
  await promise;
});

test("G3-RWS-04: staleFallback does not open a new socket when the overall budget is already exhausted", async (t) => {
  const hangSockets = new Set();
  const hangServer = createNetServer((socket) => {
    hangSockets.add(socket);
    socket.on("error", () => {});
    socket.once("close", () => hangSockets.delete(socket));
    // Intentionally accept the IPC connection and never send HTTP 101 so openSocket burns the full budget.
  });
  const hex = randomBytes(8).toString("hex");
  const isWindows = process.platform === "win32";
  const hangPipe = isWindows ? `\\\\.\\pipe\\paseo-rws-hang-${hex}` : join(tmpdir(), `paseo-rws-hang-${hex}.sock`);
  await new Promise((resolve, reject) => {
    hangServer.once("error", reject);
    hangServer.listen(hangPipe, resolve);
  });
  t.after(async () => {
    for (const s of hangSockets) s.destroy();
    hangSockets.clear();
    await new Promise((resolve) => hangServer.close(() => resolve()));
    if (!isWindows) rmSync(hangPipe, { force: true });
  });

  const { home, serverId } = setup(t, {
    pid: { ownerEndpoint: hangPipe, listen: "127.0.0.1:6767", serverId: "srv_local" },
    credential: null,
  });
  const originalWs = globalThis.WebSocket;
  let fallbackSocketCount = 0;
  globalThis.WebSocket = class CountingFallbackSocket extends FakeDaemonSocket {
    constructor(url) {
      super(url);
      if (String(url).includes("127.0.0.1:6767")) fallbackSocketCount += 1;
    }
  };
  try {
    await assert.rejects(
      removeProjectOnHost({ serverId, projectId: "proj_1", paseoHome: home, timeoutMs: 150 }),
      (error) => codeOf(error) === "RWS_LOCAL_DAEMON_UNAVAILABLE",
    );
    assert.equal(fallbackSocketCount, 0, "openSocket must fail fast before constructing a fallback socket when remaining budget <= 0");
  } finally {
    globalThis.WebSocket = originalWs;
  }
});

// ---------------------------------------------------------------------------
// RWS-R46-02 (dispatch 137-D, audit-136-z2 §4.3): contract lock on the hello
// capabilities the removal flow deliberately leaves EMPTY.
//
// The user contract is unchanged: removing a project only deletes the Paseo
// project record and archives its workspaces — it never touches disk files and
// it stops the agents. On host 0.22.2 that behaviour is carried by the host's
// COMPAT(workspaceArchiveWarnings) legacy branch: a client that does not declare
// `workspace_archive_warnings` is routed to removeProjectLegacy, which performs
// no safety inspection and does not dispose the worktree backing directory.
//
// These tests lock the CURRENT contract so the dependency cannot drift silently.
// Before the host removes that COMPAT branch (upstream observation point
// 2027-06-15), the removal flow must declare the capability and grow the same
// warnings + explicit force second confirmation the archive flow already has
// (REQ-05); until then, declaring the capability would route removal into
// archiveSet, block on running agents (RWS_TARGET_REJECTED dead end, the removal
// UI has no force confirm) and delete backing directories.
// ---------------------------------------------------------------------------

test("RWS-R46-02: the local hello explicitly omits workspace_archive_warnings (host COMPAT legacy contract)", async (t) => {
  const { run, serverId } = setup(t);
  scriptDaemon({
    serverId,
    remove: (message) => session("project.remove.response", { requestId: message.requestId, accepted: true, removedWorkspaceIds: ["ws_1"] }),
  });
  await run({ serverId, projectId: "proj_1" });
  const hello = FakeDaemonSocket.instance.sent[0];
  assert.equal(hello.type, "hello");
  assert.equal(hello.clientType, "cli");
  assert.equal(hello.protocolVersion, 1);
  assert.deepEqual(hello.capabilities, {}, "removal deliberately declares no capability on host 0.22.2");
  assert.equal(
    Object.hasOwn(hello.capabilities, "workspace_archive_warnings"),
    false,
    "declaring workspace_archive_warnings would leave the host COMPAT legacy removal flow",
  );
  assert.equal(hello.auth, undefined, "owner IPC / loopback hello carries no auth");
});

test("RWS-R46-02: the routed inner hello omits workspace_archive_warnings as well", async (t) => {
  const { run, serverId } = setup(t);
  scriptDaemon({ serverId, ...routed });
  await run({ serverId: "srv_target", projectId: "proj_1" });
  const outerHello = FakeDaemonSocket.instance.sent[0];
  assert.deepEqual(outerHello.capabilities, {});
  assert.equal(Object.hasOwn(outerHello.capabilities, "workspace_archive_warnings"), false);
  const innerHello = JSON.parse(FakeDaemonSocket.instance.sent[2].message.data);
  assert.equal(innerHello.type, "hello");
  assert.deepEqual(innerHello.capabilities, {}, "the tunneled hello keeps the same empty capability set");
  assert.equal(Object.hasOwn(innerHello.capabilities, "workspace_archive_warnings"), false);
  assert.equal(innerHello.auth, undefined);
});
