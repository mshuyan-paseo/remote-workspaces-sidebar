import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_REMOVAL_RETRY_DELAYS_MS,
  executeProjectRemovalWithRetry,
  formatProjectRemovalError,
  isTransportDisconnectedError,
} from "../client/project-removal.ts";

function transportError(message = "Transport not connected", cause) {
  return new Error(message, cause === undefined ? undefined : { cause });
}

/** Builds a `cause` chain of `hops` intermediate nodes below the given leaf error. */
function withCauseHops(leaf, hops) {
  let current = leaf;
  for (let i = 0; i < hops; i += 1) current = new Error("wrapper", { cause: current });
  return current;
}

/** Records every sleep and retry notification so tests can assert exact counts. */
function trackingHooks(sleepImplementation = async () => {}) {
  const sleeps = [];
  const retries = [];
  return {
    sleeps,
    retries,
    sleep: async (ms) => {
      sleeps.push(ms);
      await sleepImplementation(ms);
    },
    onRetrying: (attempt, total) => retries.push([attempt, total]),
  };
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
  assert.equal(isTransportDisconnectedError(new Error("permission denied")), false);
  assert.equal(isTransportDisconnectedError("Transport not connected"), false);
  assert.equal(isTransportDisconnectedError(null), false);
  assert.equal(isTransportDisconnectedError(undefined), false);
  assert.equal(isTransportDisconnectedError(42), false);
});

test("executeProjectRemovalWithRetry returns the first success without retrying", async () => {
  let calls = 0;
  const hooks = trackingHooks();
  const result = await executeProjectRemovalWithRetry({
    invoke: async () => {
      calls += 1;
      return { ok: true, calls };
    },
    hostOnline: true,
    sleep: hooks.sleep,
    onRetrying: hooks.onRetrying,
  });
  assert.deepEqual(result, { ok: true, calls: 1 });
  assert.equal(calls, 1);
  assert.deepEqual(hooks.sleeps, []);
  assert.deepEqual(hooks.retries, []);
});

test("executeProjectRemovalWithRetry succeeds on the first retry", async () => {
  let calls = 0;
  const hooks = trackingHooks();
  const result = await executeProjectRemovalWithRetry({
    invoke: async () => {
      calls += 1;
      if (calls === 1) throw transportError();
      return "removed";
    },
    hostOnline: true,
    sleep: hooks.sleep,
    onRetrying: hooks.onRetrying,
  });
  assert.equal(result, "removed");
  assert.equal(calls, 2);
  assert.deepEqual(hooks.sleeps, [1000]);
  assert.deepEqual(hooks.retries, [[1, 2]]);
});

test("executeProjectRemovalWithRetry succeeds on the second retry", async () => {
  let calls = 0;
  const hooks = trackingHooks();
  const result = await executeProjectRemovalWithRetry({
    invoke: async () => {
      calls += 1;
      if (calls <= 2) throw transportError();
      return "removed";
    },
    hostOnline: true,
    sleep: hooks.sleep,
    onRetrying: hooks.onRetrying,
  });
  assert.equal(result, "removed");
  assert.equal(calls, 3);
  assert.deepEqual(hooks.sleeps, [1000, 2000]);
  assert.deepEqual(hooks.retries, [
    [1, 2],
    [2, 2],
  ]);
});

test("executeProjectRemovalWithRetry throws the last error after exhausting retries", async () => {
  let calls = 0;
  const errors = [];
  const hooks = trackingHooks();
  await assert.rejects(
    executeProjectRemovalWithRetry({
      invoke: async () => {
        calls += 1;
        const error = transportError(`Transport not connected (attempt ${calls})`);
        errors.push(error);
        throw error;
      },
      hostOnline: true,
      sleep: hooks.sleep,
      onRetrying: hooks.onRetrying,
    }),
    (error) => error === errors[errors.length - 1],
  );
  assert.equal(calls, 3);
  assert.deepEqual(hooks.sleeps, [1000, 2000]);
  assert.equal(hooks.retries.length, 2);
});

test("executeProjectRemovalWithRetry uses the documented default delays", async () => {
  assert.deepEqual(DEFAULT_REMOVAL_RETRY_DELAYS_MS, [1000, 2000]);
  const hooks = trackingHooks();
  await assert.rejects(
    executeProjectRemovalWithRetry({
      invoke: async () => {
        throw transportError();
      },
      hostOnline: true,
      sleep: hooks.sleep,
      onRetrying: hooks.onRetrying,
    }),
  );
  assert.deepEqual(hooks.sleeps, [1000, 2000]);
  assert.deepEqual(
    hooks.retries.map(([, total]) => total),
    [2, 2],
  );
});

test("executeProjectRemovalWithRetry honours custom retry delays", async () => {
  const hooks = trackingHooks();
  let calls = 0;
  await executeProjectRemovalWithRetry({
    invoke: async () => {
      calls += 1;
      if (calls < 3) throw transportError();
    },
    hostOnline: true,
    retryDelaysMs: [10, 20, 30],
    sleep: hooks.sleep,
    onRetrying: hooks.onRetrying,
  });
  assert.equal(calls, 3);
  assert.deepEqual(hooks.sleeps, [10, 20]);
  assert.deepEqual(hooks.retries, [
    [1, 3],
    [2, 3],
  ]);
});

test("executeProjectRemovalWithRetry really waits when no sleep is injected", async () => {
  const started = Date.now();
  let calls = 0;
  await executeProjectRemovalWithRetry({
    invoke: async () => {
      calls += 1;
      if (calls === 1) throw transportError();
    },
    hostOnline: true,
    retryDelaysMs: [20],
  });
  assert.equal(calls, 2);
  assert.ok(Date.now() - started >= 15, "default sleep should have waited");
});

test("executeProjectRemovalWithRetry stops before retrying when already cancelled", async () => {
  let calls = 0;
  const hooks = trackingHooks();
  const error = transportError();
  await assert.rejects(
    executeProjectRemovalWithRetry({
      invoke: async () => {
        calls += 1;
        throw error;
      },
      hostOnline: true,
      isCancelled: () => true,
      sleep: hooks.sleep,
      onRetrying: hooks.onRetrying,
    }),
    (thrown) => thrown === error,
  );
  assert.equal(calls, 1);
  assert.deepEqual(hooks.sleeps, []);
  assert.deepEqual(hooks.retries, []);
});

test("executeProjectRemovalWithRetry stops after the wait when cancelled mid-flight", async () => {
  let calls = 0;
  let cancelled = false;
  const hooks = trackingHooks(async () => {
    cancelled = true;
  });
  const error = transportError();
  await assert.rejects(
    executeProjectRemovalWithRetry({
      invoke: async () => {
        calls += 1;
        throw error;
      },
      hostOnline: true,
      isCancelled: () => cancelled,
      sleep: hooks.sleep,
      onRetrying: hooks.onRetrying,
    }),
    (thrown) => thrown === error,
  );
  assert.equal(calls, 1);
  assert.deepEqual(hooks.sleeps, [1000]);
  assert.deepEqual(hooks.retries, [[1, 2]]);
});

test("executeProjectRemovalWithRetry does not retry when the target host is offline", async () => {
  let calls = 0;
  const hooks = trackingHooks();
  const error = transportError();
  await assert.rejects(
    executeProjectRemovalWithRetry({
      invoke: async () => {
        calls += 1;
        throw error;
      },
      hostOnline: false,
      sleep: hooks.sleep,
      onRetrying: hooks.onRetrying,
    }),
    (thrown) => thrown === error,
  );
  assert.equal(calls, 1);
  assert.deepEqual(hooks.sleeps, []);
  assert.deepEqual(hooks.retries, []);
});

test("executeProjectRemovalWithRetry does not retry non-transport errors", async () => {
  let calls = 0;
  const hooks = trackingHooks();
  const error = new Error("Project not found");
  await assert.rejects(
    executeProjectRemovalWithRetry({
      invoke: async () => {
        calls += 1;
        throw error;
      },
      hostOnline: true,
      sleep: hooks.sleep,
      onRetrying: hooks.onRetrying,
    }),
    (thrown) => thrown === error,
  );
  assert.equal(calls, 1);
  assert.deepEqual(hooks.sleeps, []);
});

test("executeProjectRemovalWithRetry rethrows a business error raised during a retry", async () => {
  let calls = 0;
  const hooks = trackingHooks();
  const business = new Error("Project is in use");
  await assert.rejects(
    executeProjectRemovalWithRetry({
      invoke: async () => {
        calls += 1;
        if (calls === 1) throw transportError();
        throw business;
      },
      hostOnline: true,
      sleep: hooks.sleep,
      onRetrying: hooks.onRetrying,
    }),
    (thrown) => thrown === business,
  );
  assert.equal(calls, 2);
  assert.deepEqual(hooks.sleeps, [1000]);
});

test("executeProjectRemovalWithRetry also retries a nested cause disconnect", async () => {
  let calls = 0;
  const hooks = trackingHooks();
  await executeProjectRemovalWithRetry({
    invoke: async () => {
      calls += 1;
      if (calls === 1) throw withCauseHops(transportError(), 2);
      return "ok";
    },
    hostOnline: true,
    sleep: hooks.sleep,
    onRetrying: hooks.onRetrying,
  });
  assert.equal(calls, 2);
});

const hosts = [
  { label: "公司-PC", status: "online" },
  { label: "家-PC", status: "offline" },
  { label: "云主机", status: "connecting" },
];

test("formatProjectRemovalError names offline hosts and points at the sidebar setting", () => {
  const message = formatProjectRemovalError(transportError(), { hostOnline: true, hosts });
  assert.equal(
    message,
    "当前侧边栏绑定的宿主主机连接已断开（离线主机：家-PC、云主机），无法转发移除请求。" +
      "请到「设置 → 侧边栏」将「主机与项目」切换到在线主机后重试，或点击下方复制 CLI 命令在目标主机执行。",
  );
  assert.match(message, /离线主机：家-PC/);
  assert.match(message, /设置 → 侧边栏/);
  assert.match(message, /主机与项目/);
  assert.match(message, /复制 CLI 命令/);
});

test("formatProjectRemovalError uses the generic hint when no host is offline", () => {
  const message = formatProjectRemovalError(transportError(), {
    hostOnline: true,
    hosts: [{ label: "公司-PC", status: "online" }],
  });
  assert.equal(
    message,
    "当前侧边栏宿主的连接已断开，请稍候重试，或到「设置 → 侧边栏」切换到在线宿主主机，" +
      "也可复制下方 CLI 命令在目标主机执行。",
  );
  assert.doesNotMatch(message, /离线主机/);
});

test("formatProjectRemovalError uses the generic hint when the target host itself is offline", () => {
  const message = formatProjectRemovalError(transportError(), { hostOnline: false, hosts });
  assert.match(message, /当前侧边栏宿主的连接已断开，请稍候重试/);
  assert.doesNotMatch(message, /离线主机/);
});

test("formatProjectRemovalError detects disconnects hidden in causes and codes", () => {
  const nested = formatProjectRemovalError(withCauseHops(transportError(), 1), {
    hostOnline: true,
    hosts,
  });
  assert.match(nested, /离线主机：家-PC/);
  const byCode = formatProjectRemovalError({ code: "DAEMON_CONNECTION_LOST" }, {
    hostOnline: true,
    hosts,
  });
  assert.match(byCode, /离线主机：家-PC/);
});

test("formatProjectRemovalError passes business errors through unchanged", () => {
  assert.equal(
    formatProjectRemovalError(new Error("Project not found"), { hostOnline: true, hosts }),
    "Project not found",
  );
  assert.equal(
    formatProjectRemovalError(new Error("Project not found"), { hostOnline: false, hosts }),
    "Project not found",
  );
  assert.equal(formatProjectRemovalError("plain string", { hostOnline: true, hosts }), "plain string");
  assert.equal(formatProjectRemovalError(404, { hostOnline: true, hosts }), "404");
  assert.equal(
    formatProjectRemovalError(new Error(""), { hostOnline: true, hosts }),
    "Error",
    "an Error without a message falls back to String(error)",
  );
});
