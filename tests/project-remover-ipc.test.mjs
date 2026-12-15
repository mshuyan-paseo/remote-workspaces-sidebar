import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { WebSocketServer } from "ws";
import { removeProjectOnHost, resolveOwnerEndpoint } from "../server/project-remover.ts";

/**
 * Real OS-level local IPC integration tests (#13415 ownerEndpoint contract).
 * No fake WebSocket: an actual node:http server + ws WebSocketServer listens
 * on a real Windows named pipe (\\.\pipe\paseo-test-<hex>) or a real Unix
 * domain socket file, and removeProjectOnHost dials it through the production
 * code path (net.connect createConnection for IPC).
 *
 * Scenarios (IPC-CONTRACT.md §3):
 *   A — new daemon: ownerEndpoint only, NO local-credential file → real
 *       handshake succeeds and the hello carries no auth/localCredential;
 *   B — no ownerEndpoint, no local-credential → loopback TCP connects without
 *       throwing ENOENT and without auth;
 *   C — stale ownerEndpoint falls back once to the live loopback listen;
 *       a restarted daemon's NEW random pipe is picked up on the next call;
 *   D — remote IPs / non-local pipes / injected paths are refused or ignored.
 */

const CREDENTIAL = "B".repeat(42) + "-";
const hex = () => randomBytes(8).toString("hex");
const isWindows = process.platform === "win32";

/** One scripted daemon endpoint: real HTTP + ws server on a pipe/socket or loopback TCP. */
async function startDaemon(t, { transport = "tcp" } = {}) {
  const server = createServer();
  const wss = new WebSocketServer({ server, path: "/ws" });
  const hellos = [];
  const sockets = [];
  const removed = [];
  wss.on("connection", (socket) => {
    sockets.push(socket);
    socket.on("message", (raw) => {
      const envelope = JSON.parse(raw.toString());
      if (envelope.type === "hello") {
        hellos.push(envelope);
        socket.send(JSON.stringify({
          type: "session",
          message: { type: "status", payload: { status: "server_info", serverId: "srv_local" } },
        }));
        return;
      }
      const message = envelope.message;
      if (envelope.type === "session" && message?.type === "project.remove.request") {
        removed.push(message.projectId);
        socket.send(JSON.stringify({
          type: "session",
          message: {
            type: "project.remove.response",
            payload: { requestId: message.requestId, accepted: true, removedWorkspaceIds: ["ws_ipc"] },
          },
        }));
      }
    });
  });
  const address = transport === "ipc"
    ? (isWindows ? `\\\\.\\pipe\\paseo-test-${hex()}` : join(tmpdir(), `paseo-test-${hex()}.sock`))
    : { port: 0, host: "127.0.0.1" };
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    if (typeof address === "string") server.listen(address, resolve);
    else server.listen(address.port, address.host, resolve);
  });
  const endpoint = typeof address === "string" ? address : `127.0.0.1:${server.address().port}`;
  t.after(async () => {
    for (const socket of sockets) socket.terminate();
    await new Promise((resolve) => wss.close(resolve));
    await new Promise((resolve) => server.close(resolve));
    if (!isWindows && typeof address === "string") rmSync(address, { force: true });
  });
  return { endpoint, hellos, removed, sockets };
}

function makeHome(t, pid, credential = null) {
  const home = mkdtempSync(join(tmpdir(), "rws-ipc-"));
  if (pid) writeFileSync(join(home, "paseo.pid"), JSON.stringify(pid));
  if (credential !== null) writeFileSync(join(home, "local-credential"), credential);
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

const run = (home, options = {}) =>
  removeProjectOnHost({ serverId: "srv_local", projectId: "proj_ipc", paseoHome: home, timeoutMs: 8000, ...options });

// ---------------------------------------------------------------------------
// Scenario A — #13415 new daemon: ownerEndpoint, no local-credential file
// ---------------------------------------------------------------------------

test("A: owner IPC handshake completes project.remove without local-credential or hello auth", async (t) => {
  const owner = await startDaemon(t, { transport: "ipc" });
  const legacy = await startDaemon(t, { transport: "tcp" });
  const home = makeHome(t, { ownerEndpoint: owner.endpoint, listen: legacy.endpoint, serverId: "srv_local" });
  const result = await run(home);
  assert.deepEqual(result, { removedWorkspaceIds: ["ws_ipc"] });
  assert.deepEqual(owner.removed, ["proj_ipc"]);
  assert.equal(owner.hellos.length, 1);
  assert.equal(owner.hellos[0].auth, undefined, "owner IPC hello must not carry auth");
  assert.equal(owner.hellos[0].localCredential, undefined);
  assert.equal(legacy.hellos.length, 0, "the live legacy listen must not be dialed while owner IPC works");
});

test("A: owner IPC works with a credential file present — it is still neither read nor sent", async (t) => {
  const owner = await startDaemon(t, { transport: "ipc" });
  const home = makeHome(t, { ownerEndpoint: owner.endpoint, serverId: "srv_local" }, CREDENTIAL);
  const result = await run(home);
  assert.deepEqual(result, { removedWorkspaceIds: ["ws_ipc"] });
  assert.equal(owner.hellos[0].auth, undefined);
});

// ---------------------------------------------------------------------------
// Scenario B — no ownerEndpoint and no local-credential: no ENOENT
// ---------------------------------------------------------------------------

test("B: legacy loopback listen without local-credential connects without ENOENT and without auth", async (t) => {
  const legacy = await startDaemon(t, { transport: "tcp" });
  const home = makeHome(t, { listen: legacy.endpoint, serverId: "srv_local" });
  const result = await run(home);
  assert.deepEqual(result, { removedWorkspaceIds: ["ws_ipc"] });
  assert.equal(legacy.hellos.length, 1);
  assert.equal(legacy.hellos[0].auth, undefined, "missing credential omits hello auth instead of throwing");
});

test("B: legacy listen with a valid credential still sends the localCredential hello", async (t) => {
  const legacy = await startDaemon(t, { transport: "tcp" });
  const home = makeHome(t, { listen: legacy.endpoint, serverId: "srv_local" }, CREDENTIAL);
  await run(home);
  assert.deepEqual(legacy.hellos[0].auth, { kind: "localCredential", token: CREDENTIAL });
});

test("B: legacy IPC listen (pipe/socket) without credential also connects auth-free", async (t) => {
  const legacy = await startDaemon(t, { transport: "ipc" });
  const home = makeHome(t, { listen: legacy.endpoint, serverId: "srv_local" });
  const result = await run(home);
  assert.deepEqual(result, { removedWorkspaceIds: ["ws_ipc"] });
  assert.equal(legacy.hellos[0].auth, undefined);
});

// ---------------------------------------------------------------------------
// Scenario C — stale ownerEndpoint fallback / restarted daemon new pipe
// ---------------------------------------------------------------------------

test("C: stale ownerEndpoint falls back once to the live loopback listen", async (t) => {
  const legacy = await startDaemon(t, { transport: "tcp" });
  const stalePipe = isWindows ? `\\\\.\\pipe\\paseo-test-stale-${hex()}` : join(tmpdir(), `paseo-stale-${hex()}.sock`);
  const home = makeHome(t, { ownerEndpoint: stalePipe, listen: legacy.endpoint, serverId: "srv_local" });
  const result = await run(home);
  assert.deepEqual(result, { removedWorkspaceIds: ["ws_ipc"] });
  assert.equal(legacy.hellos.length, 1, "the fallback listen carried the removal");
  assert.equal(legacy.hellos[0].auth, undefined);
});

test("C: stale ownerEndpoint fallback reads the legacy credential when present", async (t) => {
  const legacy = await startDaemon(t, { transport: "tcp" });
  const stalePipe = isWindows ? `\\\\.\\pipe\\paseo-test-stale-${hex()}` : join(tmpdir(), `paseo-stale-${hex()}.sock`);
  const home = makeHome(t, { ownerEndpoint: stalePipe, listen: legacy.endpoint, serverId: "srv_local" }, CREDENTIAL);
  await run(home);
  assert.deepEqual(legacy.hellos[0].auth, { kind: "localCredential", token: CREDENTIAL });
});

test("C: a restarted daemon's NEW random ownerEndpoint is re-read on the next removal", async (t) => {
  const first = await startDaemon(t, { transport: "ipc" });
  const home = makeHome(t, { ownerEndpoint: first.endpoint, serverId: "srv_local" });
  await run(home);
  assert.equal(first.hellos.length, 1);
  // Daemon restart: the pipe name changes; paseo.pid is rewritten.
  const second = await startDaemon(t, { transport: "ipc" });
  writeFileSync(join(home, "paseo.pid"), JSON.stringify({ ownerEndpoint: second.endpoint, serverId: "srv_local" }));
  const result = await run(home);
  assert.deepEqual(result, { removedWorkspaceIds: ["ws_ipc"] });
  assert.equal(second.hellos.length, 1, "the new random pipe was dialed");
  assert.equal(first.hellos.length, 1, "the old pipe was never reused");
});

test("C: stale ownerEndpoint without any usable listen fails as local daemon unavailable", async (t) => {
  const stalePipe = isWindows ? `\\\\.\\pipe\\paseo-test-stale-${hex()}` : join(tmpdir(), `paseo-stale-${hex()}.sock`);
  const home = makeHome(t, { ownerEndpoint: stalePipe, serverId: "srv_local" });
  await assert.rejects(run(home), (error) => error.code === "RWS_LOCAL_DAEMON_UNAVAILABLE");
});

// ---------------------------------------------------------------------------
// Scenario D — forward safety: remote / non-local / injected endpoints
// ---------------------------------------------------------------------------

test("D: resolveOwnerEndpoint refuses remote UNC, traversal, relative and non-IPC targets", () => {
  const refused = [
    "\\\\other-host\\pipe\\paseo",
    "\\\\other-host\\pipe\\paseo-owner-abc",
    "pipe://../evil",
    "pipe://a/b",
    "pipe://..",
    "pipe://",
    "unix://relative.sock",
    "relative.sock",
    "/tmp/../etc/passwd",
    "/tmp/../../evil.sock",
    "192.168.1.20:6767",
    "127.0.0.1:6767",
    "ws://example.com/ws",
    "wss://remote.example.com:443",
    "ssh://user@127.0.0.1:22",
    "not a valid target",
    "",
    "   ",
  ];
  for (const raw of refused) assert.equal(resolveOwnerEndpoint(raw), null, `must refuse: ${JSON.stringify(raw)}`);
});

test("D: resolveOwnerEndpoint accepts genuine local pipes and absolute Unix sockets", () => {
  const pipe = resolveOwnerEndpoint("\\\\.\\pipe\\paseo-owner-0123abcd");
  assert.equal(pipe?.isOwnerIpc, true);
  assert.equal(pipe?.local, true);
  assert.equal(pipe?.socketPath, "\\\\.\\pipe\\paseo-owner-0123abcd");
  const pipeUri = resolveOwnerEndpoint("pipe://paseo-owner-0123abcd");
  assert.equal(pipeUri?.isOwnerIpc, true);
  assert.equal(pipeUri?.socketPath, "paseo-owner-0123abcd");
  const unix = resolveOwnerEndpoint("/tmp/paseo/owner-0123abcd.sock");
  assert.equal(unix?.isOwnerIpc, true);
  assert.equal(unix?.socketPath, "/tmp/paseo/owner-0123abcd.sock");
  const unixUri = resolveOwnerEndpoint("unix:///tmp/paseo/owner-0123abcd.sock");
  assert.equal(unixUri?.isOwnerIpc, true);
  assert.equal(unixUri?.socketPath, "/tmp/paseo/owner-0123abcd.sock");
});

test("D: a remote ownerEndpoint is never dialed — the loopback listen is used instead", async (t) => {
  const legacy = await startDaemon(t, { transport: "tcp" });
  const home = makeHome(t, {
    ownerEndpoint: "\\\\other-host\\pipe\\paseo",
    listen: legacy.endpoint,
    serverId: "srv_local",
  });
  const result = await run(home);
  assert.deepEqual(result, { removedWorkspaceIds: ["ws_ipc"] });
  assert.equal(legacy.hellos.length, 1);
});

test("D: a non-loopback listen is refused before any socket or credential read", async (t) => {
  const home = makeHome(t, { listen: "192.168.1.20:6767", serverId: "srv_local" }, CREDENTIAL);
  await assert.rejects(run(home), (error) => {
    assert.equal(error.code, "RWS_LOCAL_DAEMON_UNAVAILABLE");
    assert.match(error.message, /192\.168\.1\.20:6767/);
    return true;
  });
});