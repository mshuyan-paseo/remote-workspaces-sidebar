import assert from "node:assert/strict";
import test from "node:test";
import { createPreferenceSync } from "../client/preference-sync.ts";
import {
  applyPreferenceChange,
  defaultHostTreePreferences,
} from "../shared/preferences.ts";

/**
 * Regression for R4 [优化-中 → C6]（deep-audit-r4 group3 §3.3，复现脚本
 * repro-preference-sync-strand.ts 的正式化）：设备设置在保存往返期间短暂
 * 不可用时，flush 循环 break，已排队变更搁浅；设置恢复 ready 后 sync()
 * 因 unsaved.length > 0 早退，不补存，直到下一次用户 submit。
 *
 * 状态模型见 fix-r4-20261211/design/remote-workspaces-sidebar.md §1：
 * "设置恢复 ready" 是显式事件（Recoverable），必须驱动积压冲刷。
 *
 * 所有交错用手工 deferred 与可注入 settle 确定性构造，不用 sleep 赌时序。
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

/** 冲刷微任务队列；所有替身保存都是立即结算或手工 deferred，无需真实定时器。 */
async function drain() {
  for (let i = 0; i < 100; i += 1) await Promise.resolve();
}

async function untilIdle(sync) {
  for (let i = 0; i < 100 && sync.isPending(); i += 1) await Promise.resolve();
  assert.equal(sync.isPending(), false, "the queue should drain");
}

/**
 * 可控宿主：ready 开关模拟设备设置 hook 的 ready/非 ready；save 语义与真实
 * 宿主一致（整份文档 against revision，不一致拒绝，成功发布新 revision）。
 * `tryStore` 同步落盘并返回是否被接受，供 deferred 保存替身复用真实语义。
 */
function controlledHost({ initial } = {}) {
  let document = { revision: "r1", values: initial ?? defaultHostTreePreferences() };
  let ready = true;
  let sequence = 1;
  const writes = [];
  const tryStore = (values, revision) => {
    if (revision !== document.revision) return false;
    sequence += 1;
    document = { revision: `r${sequence}`, values };
    return true;
  };
  let saveImpl = async (values, revision) => tryStore(values, revision);
  return {
    writes,
    tryStore,
    get ready() {
      return ready;
    },
    set ready(value) {
      ready = value;
    },
    get settings() {
      return ready ? { values: document.values, revision: document.revision } : null;
    },
    get stored() {
      return document.values;
    },
    get revision() {
      return document.revision;
    },
    externalWrite(change) {
      sequence += 1;
      document = { revision: `r${sequence}`, values: applyPreferenceChange(document.values, change) };
    },
    save(values, revision) {
      writes.push({ values, revision });
      return saveImpl(values, revision);
    },
    onSave(fn) {
      saveImpl = fn;
    },
  };
}

function harness(host, extra = {}) {
  const displayed = [];
  const conflicts = [];
  const sync = createPreferenceSync({
    getSettings: () => host.settings,
    save: (values, revision) => host.save(values, revision),
    onChange: (values) => displayed.push(values),
    onConflict: () => conflicts.push(1),
    settle: async () => {},
    ...extra,
  });
  return { sync, displayed, conflicts };
}

/** 保存立即落盘、但应答由手工 deferred 控制（模拟慢往返）。 */
function gatedSave(host, gate) {
  host.onSave((values, revision) => {
    const accepted = host.tryStore(values, revision);
    return gate.promise.then(() => accepted);
  });
}

// ---------------------------------------------------------------------------
// C6：搁浅队列在设置恢复后必须自动补存
// ---------------------------------------------------------------------------

test("stranded queue is flushed automatically when settings recover (repro step 3)", async () => {
  const host = controlledHost();
  const { sync } = harness(host);

  // 步骤 1：正常提交 A，保存成功。
  sync.submit({ type: "toggleHost", hostId: "A" });
  await untilIdle(sync);
  assert.equal(host.writes.length, 1);
  assert.deepEqual(host.stored.collapsedHosts, ["A"]);

  // 步骤 2：设置不可用期间提交 B → 本地乐观显示，但保存搁浅。
  host.ready = false;
  sync.submit({ type: "toggleHost", hostId: "B" });
  await drain();
  assert.equal(host.writes.length, 1, "no save while settings are unavailable");
  assert.equal(sync.isPending(), true, "B stays queued");
  assert.deepEqual(sync.getValues().collapsedHosts, ["A", "B"], "local optimistic view keeps B");
  assert.deepEqual(host.stored.collapsedHosts, ["A"], "host only persisted A");

  // 步骤 3：设置恢复 ready，视图 useEffect 调 sync() → 必须自动补存 B。
  host.ready = true;
  sync.sync();
  await untilIdle(sync);
  assert.equal(host.writes.length, 2, "recovery flushes the stranded queue without a new submit");
  assert.deepEqual(host.stored.collapsedHosts, ["A", "B"]);
  assert.equal(sync.isPending(), false);
});

test("settings going unavailable mid-save strands later changes; recovery flushes them", async () => {
  const host = controlledHost();
  const gate = deferred();
  gatedSave(host, gate);
  const { sync } = harness(host);

  // A 的保存已落盘但应答在途（手工 deferred，尚未结算）。
  sync.submit({ type: "toggleHost", hostId: "A" });
  await drain();
  assert.equal(host.writes.length, 1);
  assert.equal(sync.isPending(), true);

  // 保存往返期间设置回到非 ready，用户又提交 B。
  host.ready = false;
  sync.submit({ type: "toggleHost", hostId: "B" });
  await drain();

  // A 的应答此刻到达；循环 settle 后读不到设置 → 下一轮顶部 break，B 搁浅。
  gate.resolve(true);
  await drain();
  assert.equal(sync.isPending(), true, "B is stranded after the loop breaks");
  assert.deepEqual(sync.getValues().collapsedHosts, ["A", "B"]);

  // 恢复 → sync() 补存 B。宿主已前进到 r2，本地 revision 停在 r1，
  // 故补存先被拒再重放合并（既有契约），共 3 次写入。
  host.ready = true;
  sync.sync();
  await untilIdle(sync);
  assert.deepEqual(host.stored.collapsedHosts, ["A", "B"]);
  assert.equal(host.writes.length, 3, "A + rejected recovery + replayed recovery");
});

test("multiple changes queued during the outage are saved in one recovery batch", async () => {
  const host = controlledHost();
  const { sync } = harness(host);
  sync.submit({ type: "toggleHost", hostId: "A" });
  await untilIdle(sync);

  host.ready = false;
  sync.submit({ type: "toggleHost", hostId: "B" });
  sync.submit({ type: "toggleHost", hostId: "C" });
  await drain();
  assert.equal(host.writes.length, 1);

  host.ready = true;
  sync.sync();
  await untilIdle(sync);
  assert.equal(host.writes.length, 2, "one merged recovery batch");
  assert.deepEqual(host.stored.collapsedHosts, ["A", "B", "C"]);
});

test("recovery flush replays onto a host document that moved on during the outage", async () => {
  const host = controlledHost();
  const { sync, conflicts } = harness(host);
  sync.submit({ type: "toggleHost", hostId: "A" });
  await untilIdle(sync);

  host.ready = false;
  sync.submit({ type: "toggleHost", hostId: "B" });
  await drain();
  // 搁浅期间别处改了文档（revision 前进）。
  host.externalWrite({ type: "viewMode", value: "status" });

  host.ready = true;
  sync.sync();
  await untilIdle(sync);
  assert.deepEqual(conflicts, [], "the merge succeeds, so nothing is reported");
  assert.equal(host.stored.viewMode, "status", "the other writer's change is kept");
  assert.deepEqual(host.stored.collapsedHosts, ["A", "B"], "the stranded change is kept too");
});

test("recovery flush rolls back and reports once after a second rejection", async () => {
  const host = controlledHost();
  const { sync, displayed, conflicts } = harness(host);
  sync.submit({ type: "toggleHost", hostId: "A" });
  await untilIdle(sync);

  host.ready = false;
  sync.submit({ type: "toggleHost", hostId: "B" });
  await drain();

  // 恢复后每次保存都被拒且宿主前进 → 重放一次后二次拒绝 → 回滚 + 一次冲突。
  host.onSave(async () => {
    host.externalWrite({ type: "sort", value: "name" });
    return false;
  });
  host.ready = true;
  sync.sync();
  await untilIdle(sync);
  assert.equal(conflicts.length, 1, "exactly one conflict report");
  assert.deepEqual(sync.getValues().collapsedHosts, ["A"], "B rolled back to the host document");
  assert.equal(host.stored.sort, "name");
  assert.deepEqual(displayed.at(-1).collapsedHosts, ["A"]);
});

test("recovery with an unchanged host document still flushes the stranded queue", async () => {
  const host = controlledHost();
  const { sync } = harness(host);
  sync.submit({ type: "toggleHost", hostId: "A" });
  await untilIdle(sync);
  const revisionBefore = host.revision;

  host.ready = false;
  sync.submit({ type: "toggleHost", hostId: "B" });
  await drain();
  // 恢复后 revision 与文档都没变（hook 只是重新 ready）。
  host.ready = true;
  assert.equal(host.revision, revisionBefore);
  sync.sync();
  await untilIdle(sync);
  assert.deepEqual(host.stored.collapsedHosts, ["A", "B"]);
});

// ---------------------------------------------------------------------------
// 守卫：既有契约不因恢复分支而回归
// ---------------------------------------------------------------------------

test("sync while a save is in flight never starts a second flush", async () => {
  const host = controlledHost();
  const gate = deferred();
  gatedSave(host, gate);
  const { sync } = harness(host);

  sync.submit({ type: "toggleHost", hostId: "A" });
  await drain();
  assert.equal(host.writes.length, 1);

  // 设置在保存途中短暂不可用又恢复；sync() 不得与在途循环竞态。
  host.ready = false;
  sync.sync();
  host.ready = true;
  sync.sync();
  await drain();
  assert.equal(host.writes.length, 1, "the in-flight loop owns settlement");

  gate.resolve(true);
  await untilIdle(sync);
  assert.deepEqual(host.stored.collapsedHosts, ["A"]);
});

test("idle sync still adopts host updates and never flushes", async () => {
  const host = controlledHost();
  const { sync } = harness(host);
  host.externalWrite({ type: "viewMode", value: "status" });
  sync.sync();
  assert.equal(sync.getValues().viewMode, "status");
  assert.equal(host.writes.length, 0, "adoption is not a save");
});

test("submit before the first ready is still ignored", async () => {
  const host = controlledHost();
  host.ready = false;
  const { sync, displayed } = harness(host);
  sync.submit({ type: "toggleHost", hostId: "A" });
  await drain();
  assert.deepEqual(displayed, []);
  assert.equal(sync.isPending(), false);
  host.ready = true;
  sync.sync();
  assert.deepEqual(sync.getValues().collapsedHosts, []);
});

test("a new submit after recovery joins the recovery batch instead of racing it", async () => {
  const host = controlledHost();
  const gate = deferred();
  const { sync } = harness(host);
  sync.submit({ type: "toggleHost", hostId: "A" });
  await untilIdle(sync);

  host.ready = false;
  sync.submit({ type: "toggleHost", hostId: "B" });
  await drain();

  host.ready = true;
  gatedSave(host, gate);
  sync.sync(); // 恢复冲刷启动，B 的保存在途
  await drain();
  assert.equal(host.writes.length, 2);
  sync.submit({ type: "toggleHost", hostId: "C" }); // 在途期间的新变更
  await drain();
  assert.equal(host.writes.length, 2, "C merges into the next batch, no concurrent save");
  gate.resolve(true);
  await untilIdle(sync);
  assert.deepEqual(host.stored.collapsedHosts, ["A", "B", "C"]);
  assert.equal(host.writes.length, 3);
});

// ---------------------------------------------------------------------------
// RWS-R46-01（派单 137-D）：恢复补存路径同样不得丢在途新变更。
// 搁浅队列补存被拒（宿主在 outage 期间已前进）时，重放必须把「被拒批次 +
// 重放在途期间新提交的变更」一起应用到宿主较新文档上。
// ---------------------------------------------------------------------------

/** 保存应答由测试手工结算；接受与否在「落盘时刻」按当时 revision 判定（真实宿主语义）。 */
function pendingSaves(host) {
  const pending = [];
  host.onSave((values, revision) => {
    const gate = deferred();
    pending.push({ values, revision, gate });
    return gate.promise;
  });
  return {
    settleNext() {
      const entry = pending.shift();
      assert.ok(entry, "expected an in-flight save to settle");
      entry.gate.resolve(host.tryStore(entry.values, entry.revision));
    },
    count: () => pending.length,
  };
}

test("RWS-R46-01: recovery replay keeps a change submitted while the rejected recovery save is in flight", async () => {
  const host = controlledHost();
  const { sync, conflicts } = harness(host);
  sync.submit({ type: "toggleHost", hostId: "A" });
  await untilIdle(sync);

  // outage 期间 B 搁浅，别处又改了文档（revision 前进）。
  host.ready = false;
  sync.submit({ type: "toggleHost", hostId: "B" });
  await drain();
  host.externalWrite({ type: "toggleHost", hostId: "srv_x" });

  // 恢复 → 补存 B 的保存在途（应答手工控制）。
  host.ready = true;
  const ctl = pendingSaves(host);
  sync.sync();
  await drain();
  assert.equal(host.writes.length, 2, "the recovery flush started one save");

  // 用户在这轮被拒保存的往返内再点一次 C。
  sync.submit({ type: "toggleHost", hostId: "C" });
  await drain();
  assert.equal(host.writes.length, 2, "C stays queued behind the single in-flight save");

  // 补存落盘时 revision 已陈旧 → 被拒 → 重放。
  ctl.settleNext();
  await drain();
  assert.equal(host.writes.length, 3, "the replay starts one follow-up save");
  ctl.settleNext();
  await untilIdle(sync);

  assert.deepEqual(conflicts, [], "the merge succeeds, so nothing is reported");
  assert.deepEqual(
    host.stored.collapsedHosts,
    ["A", "srv_x", "B", "C"],
    "the stranded change, the other writer's key and the in-flight click all survive",
  );
  assert.equal(sync.isPending(), false);
});
