import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_SERVER_ID_RETRY_DELAYS_MS,
  createServerIdResolver,
} from "../client/server-id-resolver.ts";

/** Deterministic sleep that records every requested delay. */
function recorderSleep() {
  const delays = [];
  return {
    delays,
    sleep: async (ms) => {
      delays.push(ms);
    },
  };
}

test("resolves immediately and delivers the trimmed id exactly once", async () => {
  const calls = [];
  const delivered = [];
  const { delays, sleep } = recorderSleep();
  const resolver = createServerIdResolver({
    fetchSelfServerId: async () => {
      calls.push(1);
      return "  srv_self  ";
    },
    onResolved: (id) => delivered.push(id),
    sleep,
  });
  resolver.start();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(delivered, ["srv_self"]);
  assert.equal(resolver.isResolved(), true);
  assert.equal(calls.length, 1);
  assert.deepEqual(delays, []);
});

test("retries with increasing delays after a rejected lookup and then resolves", async () => {
  let attempts = 0;
  const delivered = [];
  const { delays, sleep } = recorderSleep();
  const resolver = createServerIdResolver({
    fetchSelfServerId: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("Transport not connected");
      if (attempts === 2) return undefined;
      return "srv_late";
    },
    onResolved: (id) => delivered.push(id),
    sleep,
  });
  resolver.start();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(delivered, ["srv_late"]);
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [DEFAULT_SERVER_ID_RETRY_DELAYS_MS[0], DEFAULT_SERVER_ID_RETRY_DELAYS_MS[1]]);
});

test("gives up after the bounded attempts without resolving", async () => {
  let attempts = 0;
  const delivered = [];
  const { delays, sleep } = recorderSleep();
  const resolver = createServerIdResolver({
    fetchSelfServerId: async () => {
      attempts += 1;
      throw new Error("offline");
    },
    onResolved: (id) => delivered.push(id),
    retryDelaysMs: [10, 20],
    sleep,
  });
  resolver.start();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [10, 20]);
  assert.deepEqual(delivered, []);
  assert.equal(resolver.isResolved(), false);
});

test("refresh re-runs the bounded loop after an earlier give-up (lazy re-fetch)", async () => {
  let attempts = 0;
  const delivered = [];
  const { delays, sleep } = recorderSleep();
  const resolver = createServerIdResolver({
    fetchSelfServerId: async () => {
      attempts += 1;
      return attempts >= 3 ? "srv_back" : null;
    },
    onResolved: (id) => delivered.push(id),
    retryDelaysMs: [10],
    sleep,
  });
  resolver.start();
  await new Promise((resolve) => setImmediate(resolve));
  // First round: initial attempt + one retry, both without an id.
  assert.equal(attempts, 2);
  assert.deepEqual(delivered, []);

  resolver.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(delivered, ["srv_back"]);
  assert.equal(attempts, 3);
  // The second round resolves on its first attempt, so it adds no delay.
  assert.deepEqual(delays, [10]);
});

test("refresh after resolution does not fetch again", async () => {
  let attempts = 0;
  const resolver = createServerIdResolver({
    fetchSelfServerId: async () => {
      attempts += 1;
      return "srv_first";
    },
    onResolved: () => {},
    sleep: async () => {},
  });
  resolver.start();
  await new Promise((resolve) => setImmediate(resolve));
  resolver.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(attempts, 1);
});

test("refresh while a loop is running does not start a second loop", async () => {
  let attempts = 0;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const resolver = createServerIdResolver({
    fetchSelfServerId: async () => {
      attempts += 1;
      await gate;
      return "srv_single";
    },
    onResolved: () => {},
    sleep: async () => {},
  });
  resolver.start();
  resolver.refresh();
  resolver.refresh();
  release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(attempts, 1);
  assert.equal(resolver.isResolved(), true);
});

test("cancel drops a late result and blocks further starts", async () => {
  let attempts = 0;
  const delivered = [];
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const resolver = createServerIdResolver({
    fetchSelfServerId: async () => {
      attempts += 1;
      await gate;
      return "srv_too_late";
    },
    onResolved: (id) => delivered.push(id),
    sleep: async () => {},
  });
  resolver.start();
  resolver.cancel();
  release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(delivered, []);
  assert.equal(resolver.isResolved(), false);

  resolver.start();
  resolver.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(attempts, 1);
});

test("cancel during a retry delay stops the loop before the next attempt", async () => {
  let attempts = 0;
  const resolver = createServerIdResolver({
    fetchSelfServerId: async () => {
      attempts += 1;
      return null;
    },
    onResolved: () => assert.fail("must not resolve"),
    retryDelaysMs: [10, 20],
    sleep: async () => {
      resolver.cancel();
    },
  });
  resolver.start();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(attempts, 1);
});

test("blank or whitespace-only ids count as not available yet", async () => {
  const seen = [];
  const resolver = createServerIdResolver({
    fetchSelfServerId: async () => {
      seen.push(1);
      return seen.length === 1 ? "   " : "";
    },
    onResolved: () => assert.fail("blank ids must not resolve"),
    retryDelaysMs: [10],
    sleep: async () => {},
  });
  resolver.start();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(seen.length, 2);
  assert.equal(resolver.isResolved(), false);
});

test("G3-RWS-03: cancel() clears the real defaultSleep timer immediately", async () => {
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
    const resolver = createServerIdResolver({
      fetchSelfServerId: async () => null,
      onResolved: () => assert.fail("must not resolve"),
      retryDelaysMs: [10_000],
    });
    const started = Date.now();
    resolver.start();
    await new Promise((resolve) => setImmediate(resolve));
    resolver.cancel();
    await new Promise((resolve) => originalSetTimeout(resolve, 20));
    assert.ok(cleared >= 1, `cancel() must clear the pending defaultSleep timeout (cleared=${cleared})`);
    assert.ok(Date.now() - started < 500);
  } finally {
    for (const id of pending) originalClearTimeout(id);
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
});
