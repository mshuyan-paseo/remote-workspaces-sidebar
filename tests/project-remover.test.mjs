import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  formatRemovalError,
  parseLocalCredential,
  resolveListenWsUrl,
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

test("resolveListenWsUrl normalizes supported addresses and rejects sockets", () => {
  assert.equal(resolveListenWsUrl("127.0.0.1:6767"), "ws://127.0.0.1:6767/ws");
  assert.equal(resolveListenWsUrl("tcp://127.0.0.1:6768"), "ws://127.0.0.1:6768/ws");
  assert.equal(resolveListenWsUrl("wss://example.com:8443"), "wss://example.com:8443/ws");
  assert.equal(resolveListenWsUrl("ws://127.0.0.1:6767/ws"), "ws://127.0.0.1:6767/ws");
  assert.throws(() => resolveListenWsUrl("unix:///tmp/paseo.sock"), /Socket|管道/);
  assert.throws(() => resolveListenWsUrl("\\\\.\\pipe\\paseo"), /Socket|管道/);
});

test("resolveListenWsUrl maps wildcard bind addresses to their loopback counterpart", () => {
  // Same mapping as Paseo's `resolvePrimaryLoopbackTarget`: a wildcard listener
  // accepts loopback connections but is not a reliable connect target.
  assert.equal(resolveListenWsUrl("0.0.0.0:6767"), "ws://127.0.0.1:6767/ws");
  assert.equal(resolveListenWsUrl("tcp://0.0.0.0:6768/ws"), "ws://127.0.0.1:6768/ws");
  assert.equal(resolveListenWsUrl("[::]:6767"), "ws://[::1]:6767/ws");
  assert.equal(resolveListenWsUrl("tcp://[::]:6768"), "ws://[::1]:6768/ws");
  assert.equal(resolveListenWsUrl("wss://0.0.0.0:8443"), "wss://127.0.0.1:8443/ws");
});

test("resolveListenWsUrl leaves explicit loopback and named hosts untouched", () => {
  assert.equal(resolveListenWsUrl("[::1]:6767"), "ws://[::1]:6767/ws");
  assert.equal(resolveListenWsUrl("localhost:6767"), "ws://localhost:6767/ws");
  assert.equal(resolveListenWsUrl("127.0.0.1:6767"), "ws://127.0.0.1:6767/ws");
  assert.equal(resolveListenWsUrl("192.168.1.20:6767"), "ws://192.168.1.20:6767/ws");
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
