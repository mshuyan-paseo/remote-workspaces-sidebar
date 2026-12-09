import assert from "node:assert/strict";
import test from "node:test";
import {
  REMOVAL_RPC_POOL_KEY,
  getRemovalRpcPoolEntries,
  registerRemovalRpcExecutor,
} from "../client/removal-rpc-pool.ts";

function makeInvoke(name) {
  const calls = [];
  const invoke = async (input) => {
    calls.push(input);
    return { removedWorkspaceIds: [name] };
  };
  return { invoke, calls };
}

test("registerRemovalRpcExecutor adds an entry with an unknown serverId", async () => {
  const root = {};
  const { invoke } = makeInvoke("a");
  const registration = registerRemovalRpcExecutor(invoke, root);
  const entries = getRemovalRpcPoolEntries(root);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].serverId, null);
  assert.equal(entries[0].invoke, invoke);
  assert.equal(typeof entries[0].id, "symbol");
  assert.deepEqual(await entries[0].invoke({ serverId: "s", projectId: "p" }), {
    removedWorkspaceIds: ["a"],
  });
  registration.unregister();
});

test("setServerId trims the id and ignores blank values", () => {
  const root = {};
  const registration = registerRemovalRpcExecutor(makeInvoke("a").invoke, root);
  registration.setServerId("   ");
  registration.setServerId("");
  assert.equal(getRemovalRpcPoolEntries(root)[0].serverId, null);
  registration.setServerId("  srv_abc\n");
  assert.equal(getRemovalRpcPoolEntries(root)[0].serverId, "srv_abc");
  registration.setServerId("");
  assert.equal(getRemovalRpcPoolEntries(root)[0].serverId, "srv_abc", "blank must not clear the id");
  registration.unregister();
});

test("unregister is idempotent and leaves other registrations intact", () => {
  const root = {};
  const a = registerRemovalRpcExecutor(makeInvoke("a").invoke, root);
  const b = registerRemovalRpcExecutor(makeInvoke("b").invoke, root);
  b.setServerId("srv_b");
  assert.equal(getRemovalRpcPoolEntries(root).length, 2);

  a.unregister();
  a.unregister();
  a.setServerId("srv_a");
  const remaining = getRemovalRpcPoolEntries(root);
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].serverId, "srv_b", "an unregistered entry is never resurrected");

  b.unregister();
  b.unregister();
  assert.deepEqual(getRemovalRpcPoolEntries(root), []);
  assert.deepEqual(getRemovalRpcPoolEntries({}), [], "a fresh root has an empty pool");
});

test("snapshots are immutable and do not change when the entry is updated later", () => {
  const root = {};
  const registration = registerRemovalRpcExecutor(makeInvoke("a").invoke, root);
  const [before] = getRemovalRpcPoolEntries(root);
  assert.equal(Object.isFrozen(before), true);
  registration.setServerId("srv_late");
  const [after] = getRemovalRpcPoolEntries(root);
  assert.equal(before.serverId, null, "older snapshots keep the value captured at read time");
  assert.equal(after.serverId, "srv_late");
  assert.equal(after.id, before.id, "the same registration keeps a stable id");
  assert.notEqual(after, before, "every read returns a fresh snapshot");
  registration.unregister();
});

test("a custom root is fully isolated from globalThis", () => {
  const globalBefore = getRemovalRpcPoolEntries().length;
  const root = {};
  const registration = registerRemovalRpcExecutor(makeInvoke("isolated").invoke, root);
  registration.setServerId("srv_isolated");
  assert.equal(getRemovalRpcPoolEntries(root).length, 1);
  assert.equal(getRemovalRpcPoolEntries().length, globalBefore, "globalThis must stay untouched");
  const [isolated] = getRemovalRpcPoolEntries(root);
  assert.equal(
    getRemovalRpcPoolEntries().some((entry) => entry.id === isolated.id),
    false,
    "the isolated entry must not be visible through globalThis",
  );
  registration.unregister();
});

test("the default root is globalThis and the Symbol.for key is shared", () => {
  const before = getRemovalRpcPoolEntries().length;
  const registration = registerRemovalRpcExecutor(makeInvoke("global").invoke);
  registration.setServerId("srv_global");
  const entries = getRemovalRpcPoolEntries();
  assert.equal(entries.length, before + 1);
  assert.equal(entries.filter((e) => e.serverId === "srv_global").length, 1);
  assert.equal(Symbol.for("paseo.plugin.remote-workspaces-sidebar.removal-rpc-pool.v1"), REMOVAL_RPC_POOL_KEY);
  registration.unregister();
  assert.equal(getRemovalRpcPoolEntries().length, before);
});
