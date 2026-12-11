import assert from "node:assert/strict";
import test from "node:test";
import { createProjectListReadiness } from "../client/project-list-readiness.ts";

/**
 * Unit tests for the authoritative empty-list readiness tracker
 * (client/project-list-readiness.ts). All interleavings are constructed with
 * manually-resolved deferred probes — no sleep-based timing bets.
 *
 * State model: fix-r4-20261211/design/remote-workspaces-sidebar.md §2.
 * Covered invariants: one probe in flight per host; one attempt per episode
 * (no retry storm on failure); late / cross-session / post-dispose results are
 * discarded (C3); offline hosts are never probed; confirmation is cleared when
 * refs arrive or the session ends; dispose ends sessions without poisoning the
 * tracker (a StrictMode remount observes fresh sessions); an answer confirms
 * only the episode that launched it (episode token) — a superseded answer,
 * including one whose refs arrived mid-flight, never confirms.
 */

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const drain = async () => {
  for (let i = 0; i < 100; i += 1) await Promise.resolve();
};

const online = (id) => ({ serverId: id, status: "online" });
const offline = (id) => ({ serverId: id, status: "offline" });
const ref = (hostId) => ({ hostId });

/** Probe替身：记录每次调用并返回手工 deferred，按主机独立控制结算。 */
function probeHarness() {
  const calls = [];
  const byHost = new Map();
  const probe = (serverId) => {
    const d = deferred();
    calls.push({ serverId, ...d });
    byHost.set(serverId, d);
    return d.promise;
  };
  return { calls, byHost, probe };
}

test("online host with an empty store probes once and confirms on an empty answer", async () => {
  const { calls, byHost, probe } = probeHarness();
  let updates = 0;
  const readiness = createProjectListReadiness({ probe, onUpdate: () => (updates += 1) });

  readiness.observe([online("H")], []);
  assert.equal(calls.length, 1, "one probe for the empty online host");
  assert.equal(readiness.confirmedEmptyHostIds().has("H"), false, "not confirmed while in flight");

  byHost.get("H").resolve(0);
  await drain();
  assert.equal(readiness.confirmedEmptyHostIds().has("H"), true, "empty answer confirms readiness");
  assert.equal(updates, 1, "onUpdate fired once");

  // Further observes with the same empty store do not re-probe.
  readiness.observe([online("H")], []);
  assert.equal(calls.length, 1, "no duplicate probe once confirmed");
});

test("a non-empty answer does not confirm; readiness then comes from refs", async () => {
  const { calls, byHost, probe } = probeHarness();
  const readiness = createProjectListReadiness({ probe });
  readiness.observe([online("H")], []);
  byHost.get("H").resolve(3);
  await drain();
  assert.equal(readiness.confirmedEmptyHostIds().has("H"), false, "non-empty answer is not an empty confirmation");
  // Refs arrive: the host is ready via refs (scope builder's job), tracker keeps no confirmation.
  readiness.observe([online("H")], [ref("H")]);
  assert.equal(readiness.confirmedEmptyHostIds().has("H"), false);
  assert.equal(calls.length, 1, "no extra probe while refs are present");
});

test("a rejected probe confirms nothing and is not retried within the episode", async () => {
  const { calls, byHost, probe } = probeHarness();
  const readiness = createProjectListReadiness({ probe });
  readiness.observe([online("H")], []);
  byHost.get("H").reject(new Error("transport"));
  await drain();
  assert.equal(readiness.confirmedEmptyHostIds().has("H"), false);
  readiness.observe([online("H")], []);
  readiness.observe([online("H")], []);
  assert.equal(calls.length, 1, "no retry storm after a failure in the same episode");
});

test("a synchronous probe throw confirms nothing and does not storm", async () => {
  let calls = 0;
  const readiness = createProjectListReadiness({
    probe: () => {
      calls += 1;
      throw new Error("getPaseoClient unavailable");
    },
  });
  readiness.observe([online("H")], []);
  readiness.observe([online("H")], []);
  assert.equal(calls, 1, "one attempt, then conservative retention");
  assert.equal(readiness.confirmedEmptyHostIds().has("H"), false);
});

test("store going non-empty then empty again starts a fresh probe episode", async () => {
  const { calls, byHost, probe } = probeHarness();
  const readiness = createProjectListReadiness({ probe });
  readiness.observe([online("H")], []);
  byHost.get("H").resolve(2); // non-empty: wait for refs
  await drain();
  readiness.observe([online("H")], [ref("H")]); // refs arrive
  readiness.observe([online("H")], []); // all projects deleted -> new episode
  assert.equal(calls.length, 2, "a new probe fires for the new empty episode");
  byHost.get("H").resolve(0);
  await drain();
  assert.equal(readiness.confirmedEmptyHostIds().has("H"), true);
});

test("confirmation is cleared when refs arrive after an empty confirmation", async () => {
  const { byHost, probe } = probeHarness();
  const readiness = createProjectListReadiness({ probe });
  readiness.observe([online("H")], []);
  byHost.get("H").resolve(0);
  await drain();
  assert.equal(readiness.confirmedEmptyHostIds().has("H"), true);
  readiness.observe([online("H")], [ref("H")]); // a project was added
  assert.equal(readiness.confirmedEmptyHostIds().has("H"), false, "new data invalidates the empty confirmation");
});

test("going offline ends the session; a late empty answer is discarded (C3)", async () => {
  const { calls, byHost, probe } = probeHarness();
  let updates = 0;
  const readiness = createProjectListReadiness({ probe, onUpdate: () => (updates += 1) });
  readiness.observe([online("H")], []);
  const late = byHost.get("H");
  readiness.observe([offline("H")], []); // session ends while probe in flight
  readiness.observe([online("H")], []); // reconnect: new session, new probe
  assert.equal(calls.length, 2, "the new session probes again");
  late.resolve(0); // old session's answer arrives late
  await drain();
  assert.equal(readiness.confirmedEmptyHostIds().has("H"), false, "late cross-session answer is discarded");
  assert.equal(updates, 0, "no onUpdate from a discarded result");
  // The new session's own answer still works.
  byHost.get("H").resolve(0);
  await drain();
  assert.equal(readiness.confirmedEmptyHostIds().has("H"), true);
  assert.equal(updates, 1);
});

test("a host removed from the directory ends its session; late answer discarded", async () => {
  const { byHost, probe } = probeHarness();
  const readiness = createProjectListReadiness({ probe });
  readiness.observe([online("H")], []);
  const late = byHost.get("H");
  readiness.observe([], []); // H left the directory
  late.resolve(0);
  await drain();
  assert.equal(readiness.confirmedEmptyHostIds().has("H"), false);
});

test("dispose discards a late answer; a later observe begins fresh sessions (StrictMode remount)", async () => {
  const { calls, byHost, probe } = probeHarness();
  let updates = 0;
  const readiness = createProjectListReadiness({ probe, onUpdate: () => (updates += 1) });
  readiness.observe([online("H")], []);
  const late = byHost.get("H");
  readiness.dispose();
  late.resolve(0);
  await drain();
  assert.equal(readiness.confirmedEmptyHostIds().size, 0);
  assert.equal(updates, 0, "a pre-dispose answer never confirms or notifies");
  // React StrictMode runs cleanup then re-mounts the SAME component instance:
  // the tracker must keep working when observed again, not stay poisoned.
  readiness.observe([online("H")], []);
  assert.equal(calls.length, 2, "the fresh session probes again after dispose");
  byHost.get("H").resolve(0);
  await drain();
  assert.equal(readiness.confirmedEmptyHostIds().has("H"), true);
  assert.equal(updates, 1);
});

test("dispose after a confirmation clears it; remount re-probes", async () => {
  const { calls, byHost, probe } = probeHarness();
  const readiness = createProjectListReadiness({ probe });
  readiness.observe([online("H")], []);
  byHost.get("H").resolve(0);
  await drain();
  assert.equal(readiness.confirmedEmptyHostIds().has("H"), true);
  readiness.dispose();
  assert.equal(readiness.confirmedEmptyHostIds().size, 0, "confirmation ends with the session");
  readiness.observe([online("H")], []);
  assert.equal(calls.length, 2, "a new session probes again");
});

test("a late empty answer does not confirm while refs are present (readiness comes from refs)", async () => {
  const { calls, byHost, probe } = probeHarness();
  const readiness = createProjectListReadiness({ probe });
  readiness.observe([online("H")], []); // probe starts while the store is empty
  readiness.observe([online("H")], [ref("H")]); // refs arrive mid-flight and STAY -> new episode
  byHost.get("H").resolve(0); // answer from the pre-refs episode: superseded, must not confirm
  await drain();
  assert.equal(
    readiness.confirmedEmptyHostIds().has("H"),
    false,
    "a non-empty store must not be marked confirmed-empty by a stale answer",
  );
  // The store empties again later: a fresh episode probes and may confirm.
  readiness.observe([online("H")], []);
  assert.equal(calls.length, 2, "the new empty episode probes again");
  byHost.get("H").resolve(0);
  await drain();
  assert.equal(readiness.confirmedEmptyHostIds().has("H"), true);
});

test("an answer from a superseded episode never confirms; the current episode probes again", async () => {
  const { calls, byHost, probe } = probeHarness();
  let updates = 0;
  const readiness = createProjectListReadiness({ probe, onUpdate: () => (updates += 1) });
  readiness.observe([online("H")], []); // episode A: probe P1 launches
  const first = byHost.get("H");
  readiness.observe([online("H")], [ref("H")]); // refs arrive mid-flight -> episode B
  readiness.observe([online("H")], []); // empty again -> episode C
  assert.equal(calls.length, 1, "the in-flight probe blocks a second one until it settles");
  first.resolve(0); // P1's answer belongs to episode A, not the current episode C
  await drain();
  assert.equal(readiness.confirmedEmptyHostIds().has("H"), false, "only the launching episode's probe may confirm it");
  assert.equal(updates, 0, "a superseded answer never notifies");
  readiness.observe([online("H")], []); // P1 settled -> episode C gets its own probe
  assert.equal(calls.length, 2, "the current episode re-probes after the superseded answer");
  byHost.get("H").resolve(0);
  await drain();
  assert.equal(readiness.confirmedEmptyHostIds().has("H"), true);
  assert.equal(updates, 1);
});

test("offline hosts are never probed", () => {
  const { calls, probe } = probeHarness();
  const readiness = createProjectListReadiness({ probe });
  readiness.observe([offline("A"), { serverId: "B", status: "connecting" }], []);
  assert.equal(calls.length, 0);
  assert.equal(readiness.confirmedEmptyHostIds().size, 0);
});

test("multiple hosts probe and confirm independently", async () => {
  const { calls, byHost, probe } = probeHarness();
  const readiness = createProjectListReadiness({ probe });
  readiness.observe([online("A"), online("B")], [ref("B")]);
  assert.equal(calls.length, 1, "only the empty host A is probed; B has refs");
  assert.equal(calls[0].serverId, "A");
  byHost.get("A").resolve(0);
  await drain();
  assert.deepEqual([...readiness.confirmedEmptyHostIds()], ["A"]);
});

test("a failed episode re-probes after the host reconnects", async () => {
  const { calls, byHost, probe } = probeHarness();
  const readiness = createProjectListReadiness({ probe });
  readiness.observe([online("H")], []);
  byHost.get("H").reject(new Error("down"));
  await drain();
  readiness.observe([offline("H")], []);
  readiness.observe([online("H")], []);
  assert.equal(calls.length, 2, "a new session gets a fresh attempt");
  byHost.get("H").resolve(0);
  await drain();
  assert.equal(readiness.confirmedEmptyHostIds().has("H"), true);
});