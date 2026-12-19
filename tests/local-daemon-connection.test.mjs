// Dispatch 27 regression for the shared local-daemon-connection module + rws adapter.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  DaemonNotReadyError,
  NoLocalAddressError,
  assertResolutionReady,
  resolveLocalDaemonCandidates,
  grammarOwnerValidator,
} from "../server/local-daemon-connection.ts";
import { resolveDaemonEndpoint, resolveOwnerEndpoint } from "../server/project-remover.ts";

async function makeHome(t) {
  const dir = await mkdtemp(join(tmpdir(), "rws-conn-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
const writePid = (home, obj) => writeFile(join(home, "paseo.pid"), JSON.stringify(obj), "utf8");
const writeConfig = (home, listen) =>
  writeFile(join(home, "config.json"), JSON.stringify({ daemon: { listen } }), "utf8");

test("multi-listen config is comma-split when pid.listen is null (cage restart)", async (t) => {
  const home = await makeHome(t);
  await writePid(home, { listen: null });
  await writeConfig(home, "127.0.0.1:6767,127.0.0.1:6768");
  const r = resolveLocalDaemonCandidates(home);
  assert.equal(r.readiness, "ready");
  assert.equal(r.fallbackListen, "127.0.0.1:6767");
  assert.deepEqual(r.candidates, ["127.0.0.1:6767", "127.0.0.1:6768"]);
});

test("pid.listen null with no config is not-ready (wait), not a config error", async (t) => {
  const home = await makeHome(t);
  await writePid(home, { listen: null });
  const r = resolveLocalDaemonCandidates(home);
  assert.equal(r.readiness, "not-ready");
  assert.throws(() => assertResolutionReady(r), DaemonNotReadyError);
});

test("non-loopback listen is rejected as no-address and never dialed", async (t) => {
  const home = await makeHome(t);
  await writePid(home, { listen: "192.168.1.5:6767" });
  const r = resolveLocalDaemonCandidates(home);
  assert.equal(r.readiness, "no-address");
  assert.throws(() => assertResolutionReady(r), NoLocalAddressError);
});

test("owner IPC takes priority over loopback listen (grammar validator)", async (t) => {
  const home = await makeHome(t);
  await writePid(home, { ownerEndpoint: "\\\\.\\pipe\\paseo-owner-0123abcd", listen: "127.0.0.1:6767" });
  const r = resolveLocalDaemonCandidates(home, grammarOwnerValidator);
  assert.equal(r.owner?.address, "\\\\.\\pipe\\paseo-owner-0123abcd");
  assert.equal(r.fallbackListen, "127.0.0.1:6767");
});

test("resolveDaemonEndpoint still maps wildcards and normalizes each multi-listen candidate", () => {
  assert.deepEqual(resolveDaemonEndpoint("0.0.0.0:6767"), { url: "ws://127.0.0.1:6767/ws", local: true });
  assert.deepEqual(resolveDaemonEndpoint("127.0.0.1:6768"), { url: "ws://127.0.0.1:6768/ws", local: true });
  assert.equal(resolveDaemonEndpoint("192.168.1.5:6767").local, false);
});

test("resolveOwnerEndpoint accepts local IPC and refuses remote/traversal", () => {
  const pipe = resolveOwnerEndpoint("\\\\.\\pipe\\paseo-owner-0123abcd");
  assert.equal(pipe.isOwnerIpc, true);
  assert.equal(pipe.socketPath, "\\\\.\\pipe\\paseo-owner-0123abcd");
  assert.equal(resolveOwnerEndpoint("\\\\other-host\\pipe\\paseo"), null);
  assert.equal(resolveOwnerEndpoint("/tmp/../etc/passwd"), null);
});