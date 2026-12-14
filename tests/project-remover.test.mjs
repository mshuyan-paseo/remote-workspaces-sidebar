import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  describeNonLoopbackEndpoint,
  formatRemovalError,
  parseLocalCredential,
  resolveDaemonEndpoint,
  resolvePaseoHome,
} from "../server/project-remover.ts";

test("resolvePaseoHome expands tilde and falls back to ~/.paseo", () => {
  assert.equal(resolvePaseoHome({}), join(homedir(), ".paseo"));
  assert.equal(resolvePaseoHome({ PASEO_HOME: "~" }), homedir());
  assert.equal(
    resolvePaseoHome({ PASEO_HOME: "~/.paseo-custom" }),
    resolve(join(homedir(), ".paseo-custom")),
  );
});

test("resolveDaemonEndpoint normalizes loopback TCP addresses used for the local credential", () => {
  assert.deepEqual(resolveDaemonEndpoint("127.0.0.1:6767"), {
    url: "ws://127.0.0.1:6767/ws",
    local: true,
  });
  assert.deepEqual(resolveDaemonEndpoint("tcp://127.0.0.1:6768"), {
    url: "ws://127.0.0.1:6768/ws",
    local: true,
  });
  assert.deepEqual(resolveDaemonEndpoint("wss://127.0.0.1:8443"), {
    url: "wss://127.0.0.1:8443/ws",
    local: true,
  });
  assert.deepEqual(resolveDaemonEndpoint("ws://127.0.0.1:6767/ws"), {
    url: "ws://127.0.0.1:6767/ws",
    local: true,
  });
});

test("resolveDaemonEndpoint maps wildcard bind addresses to their loopback counterpart", () => {
  // Same mapping as Paseo's `resolvePrimaryLoopbackTarget`: a wildcard listener
  // accepts loopback connections but is not a reliable connect target.
  assert.deepEqual(resolveDaemonEndpoint("0.0.0.0:6767"), {
    url: "ws://127.0.0.1:6767/ws",
    local: true,
  });
  assert.deepEqual(resolveDaemonEndpoint("tcp://0.0.0.0:6768"), {
    url: "ws://127.0.0.1:6768/ws",
    local: true,
  });
  assert.deepEqual(resolveDaemonEndpoint("[::]:6767"), {
    url: "ws://[::1]:6767/ws",
    local: true,
  });
  assert.deepEqual(resolveDaemonEndpoint("tcp://[::]:6768"), {
    url: "ws://[::1]:6768/ws",
    local: true,
  });
  assert.deepEqual(resolveDaemonEndpoint("wss://0.0.0.0:8443"), {
    url: "wss://127.0.0.1:8443/ws",
    local: true,
  });
});

test("resolveDaemonEndpoint keeps loopback and named hosts local", () => {
  assert.deepEqual(resolveDaemonEndpoint("[::1]:6767"), {
    url: "ws://[::1]:6767/ws",
    local: true,
  });
  assert.deepEqual(resolveDaemonEndpoint("localhost:6767"), {
    url: "ws://localhost:6767/ws",
    local: true,
  });
});

test("resolveDaemonEndpoint marks a non-loopback listen as not local", () => {
  // Paseo 0.21 rejects `localCredential` on a non-loopback address, so the
  // caller must refuse before reading or sending the credential.
  const endpoint = resolveDaemonEndpoint("192.168.1.20:6767");
  assert.deepEqual(endpoint, { url: "ws://192.168.1.20:6767/ws", local: false });

  const tailscale = resolveDaemonEndpoint("100.64.0.7:6767");
  assert.equal(tailscale.local, false);
  assert.match(describeNonLoopbackEndpoint(tailscale, "proj_1"), /100\.64\.0\.7:6767/);
  assert.match(describeNonLoopbackEndpoint(tailscale, "proj_1"), /paseo project delete proj_1/);
});

test("resolveDaemonEndpoint supports Unix sockets and Windows named pipes over IPC", () => {
  const unix = resolveDaemonEndpoint("unix:///tmp/paseo.sock");
  assert.equal(unix.local, true);
  assert.equal(unix.socketPath, "/tmp/paseo.sock");
  assert.match(unix.url, /^ws\+unix:/);

  const pipe = resolveDaemonEndpoint("\\\\.\\pipe\\paseo");
  assert.equal(pipe.local, true);
  assert.equal(pipe.socketPath, "\\\\.\\pipe\\paseo");

  const pipeUri = resolveDaemonEndpoint("pipe://paseo-daemon");
  assert.equal(pipeUri.local, true);
  assert.equal(pipeUri.socketPath, "paseo-daemon");
});

test("parseLocalCredential validates 43-char URL-safe base64 token", () => {
  const valid = "A".repeat(42) + "_";
  assert.equal(parseLocalCredential(`  ${valid}\n`), valid);
  assert.equal(parseLocalCredential("too-short"), null);
  assert.equal(parseLocalCredential("invalid token with spaces 123456789012345678"), null);
});

test("formatRemovalError redacts credential tokens from error text", () => {
  const secret = "sEcReT_tOkEn_123456789012345678901234567890";
  const formatted = formatRemovalError(
    new Error(`Auth failed with token ${secret} and {"token":"${secret}"}`),
    "srv_test",
    [secret],
  );
  assert.ok(!formatted.includes(secret));
  assert.match(formatted, /\[REDACTED\]/);
});
