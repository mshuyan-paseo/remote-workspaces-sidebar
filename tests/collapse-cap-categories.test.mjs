import assert from "node:assert/strict";
import test from "node:test";
import {
  applyPreferenceChange,
  defaultHostTreePreferences,
  hostIdOfProjectKey,
  pruneCollapsedKeys,
} from "../shared/preferences.ts";

// 钉住设计契约值（shared/preferences.ts 的 MAX_RETAINED_STALE_PROJECT_KEYS）。
// 不顶层导入该常量：旧代码尚无此导出时顶层导入会让整文件链接失败，
// 掩盖淘汰类别本身的断言失败（先红证据需指向缺陷而非缺导出）。
const MAX_RETAINED_STALE_PROJECT_KEYS = 200;

/**
 * Review S1（主控升级为必修）：200 上限只作用于"确定失效"的保留键——
 * 归属主机已不在主机目录（已移除主机）的键、以及无法归属任何已知主机的键。
 * 归属仍登记在目录中的主机（无论在线未就绪还是离线）的键永不因上限淘汰：
 * 其数量受该主机真实项目数约束，就绪后失效键仍按既有按主机规则裁剪。
 * 上限仅在主机目录已应答（scope.prunable，复用 host-tree-view 既有门）时生效；
 * 目录未应答时不淘汰任何键。
 *
 * 状态模型见 fix-r4-20261211/design/remote-workspaces-sidebar.md §3.2–3.3。
 * 键格式遵循真实 SDK 契约：JSON.stringify([hostId, id])。
 */
const projectKey = (hostId, id) => JSON.stringify([hostId, id]);
const GROUP_KEYS = ["pinned", "status:running", "status:done"];

function collapsedValues(keys) {
  let values = defaultHostTreePreferences();
  for (const key of keys) values = applyPreferenceChange(values, { type: "toggleProject", projectKey: key });
  return values;
}

const keysOf = (hostId, count) => Array.from({ length: count }, (_, i) => projectKey(hostId, `p${i}`));

// ---------------------------------------------------------------------------
// 目录内主机（离线 / 在线未就绪）的键永不因上限淘汰
// ---------------------------------------------------------------------------

test("offline host still in the directory: 300 valid keys are never evicted by the cap", () => {
  const keys = keysOf("srv_off", 300);
  const values = collapsedValues(keys);
  const scope = {
    prunable: true,
    hostIds: ["srv_off"], // 仍登记在目录中，只是离线（不在 readyHostIds）
    projectKeys: [],
    groupKeys: GROUP_KEYS,
    readyHostIds: [],
  };
  const pruned = pruneCollapsedKeys(values, scope);
  assert.equal(pruned.collapsedProjects.length, 300, "a registered offline host's keys are bounded by its real project count, not the cap");
  assert.deepEqual(pruned.collapsedProjects, keys, "order and content unchanged");
});

test("online-but-not-ready host in the directory: its keys are never evicted by the cap", () => {
  // 主机在线但项目列表尚未到达（既无 ref 也无空确认）：键是有效的，只是暂不就绪。
  const keys = keysOf("srv_loading", MAX_RETAINED_STALE_PROJECT_KEYS + 50);
  const values = collapsedValues(keys);
  const scope = {
    prunable: true,
    hostIds: ["srv_loading"],
    projectKeys: [],
    groupKeys: GROUP_KEYS,
    readyHostIds: [],
  };
  const pruned = pruneCollapsedKeys(values, scope);
  assert.deepEqual(pruned.collapsedProjects, keys, "loading-host keys survive regardless of arrival order");
});

test("mixed: registered-host keys are protected while removed-host keys are capped", () => {
  const offlineKeys = keysOf("srv_off", 150); // 目录内、离线 → 保护
  const removedKeys = keysOf("srv_gone", MAX_RETAINED_STALE_PROJECT_KEYS + 50); // 已移除 → 确定失效
  const values = collapsedValues([...offlineKeys, ...removedKeys]);
  const scope = {
    prunable: true,
    hostIds: ["srv_off"],
    projectKeys: [],
    groupKeys: GROUP_KEYS,
    readyHostIds: [],
  };
  const pruned = pruneCollapsedKeys(values, scope);
  assert.equal(pruned.collapsedProjects.length, 150 + MAX_RETAINED_STALE_PROJECT_KEYS);
  assert.deepEqual(pruned.collapsedProjects.slice(0, 150), offlineKeys, "every registered-host key survives");
  assert.deepEqual(pruned.collapsedProjects.slice(150), removedKeys.slice(50), "only the oldest removed-host keys are evicted");
});

// ---------------------------------------------------------------------------
// 确定失效的键（已移除主机 / 无法归属）超过上限时按最旧淘汰
// ---------------------------------------------------------------------------

test("removed host's keys beyond the cap are evicted oldest-first", () => {
  const keys = keysOf("srv_gone", MAX_RETAINED_STALE_PROJECT_KEYS + 50);
  const values = collapsedValues(keys);
  const scope = {
    prunable: true,
    hostIds: ["srv_here"], // srv_gone 已不在目录中
    projectKeys: [],
    groupKeys: GROUP_KEYS,
    readyHostIds: ["srv_here"],
  };
  const pruned = pruneCollapsedKeys(values, scope);
  assert.equal(pruned.collapsedProjects.length, MAX_RETAINED_STALE_PROJECT_KEYS);
  assert.deepEqual(pruned.collapsedProjects, keys.slice(50), "the oldest removed-host keys are evicted");
});

test("unattributable keys beyond the cap are evicted oldest-first", () => {
  const keys = Array.from({ length: MAX_RETAINED_STALE_PROJECT_KEYS + 3 }, (_, i) => `not-a-project-key-${i}`);
  const values = collapsedValues(keys);
  const scope = {
    prunable: true,
    hostIds: ["srv_a"],
    projectKeys: [],
    groupKeys: GROUP_KEYS,
    readyHostIds: ["srv_a"],
  };
  const pruned = pruneCollapsedKeys(values, scope);
  assert.equal(pruned.collapsedProjects.length, MAX_RETAINED_STALE_PROJECT_KEYS);
  assert.deepEqual(pruned.collapsedProjects, keys.slice(3));
  for (const key of pruned.collapsedProjects) assert.equal(hostIdOfProjectKey(key), null);
});

test("known keys are never evicted even when definitely-stale keys exceed the cap", () => {
  const known = projectKey("srv_here", "live");
  const removed = keysOf("srv_gone", MAX_RETAINED_STALE_PROJECT_KEYS + 5);
  const values = collapsedValues([known, ...removed]);
  const scope = {
    prunable: true,
    hostIds: ["srv_here"],
    projectKeys: [known],
    groupKeys: GROUP_KEYS,
    readyHostIds: ["srv_here"],
  };
  const pruned = pruneCollapsedKeys(values, scope);
  assert.equal(pruned.collapsedProjects.length, MAX_RETAINED_STALE_PROJECT_KEYS + 1);
  assert.equal(pruned.collapsedProjects[0], known, "the existing project's key survives");
  assert.deepEqual(pruned.collapsedProjects.slice(1), removed.slice(5));
});

// ---------------------------------------------------------------------------
// 主机目录未应答：不淘汰任何键
// ---------------------------------------------------------------------------

test("directory not answered (prunable false): nothing is evicted", () => {
  const keys = keysOf("srv_gone", MAX_RETAINED_STALE_PROJECT_KEYS + 50);
  const values = collapsedValues(keys);
  const scope = {
    prunable: false,
    hostIds: [],
    projectKeys: [],
    groupKeys: GROUP_KEYS,
    readyHostIds: [],
  };
  const pruned = pruneCollapsedKeys(values, scope);
  assert.deepEqual(pruned.collapsedProjects, keys, "no eviction before the host directory has answered");
});

test("scope without the directory-answered signal defaults to no eviction", () => {
  const keys = keysOf("srv_gone", MAX_RETAINED_STALE_PROJECT_KEYS + 50);
  const values = collapsedValues(keys);
  const scope = { hostIds: [], projectKeys: [], groupKeys: GROUP_KEYS, readyHostIds: [] };
  const pruned = pruneCollapsedKeys(values, scope);
  assert.deepEqual(pruned.collapsedProjects, keys, "absent prunable is treated conservatively");
});

// ---------------------------------------------------------------------------
// 守卫：既有按主机裁剪与冗余保存优化不回归
// ---------------------------------------------------------------------------

test("a ready host's stale keys are still pruned by the per-host rule", () => {
  const live = projectKey("srv_on", "live");
  const stale = projectKey("srv_on", "gone");
  const values = collapsedValues([live, stale]);
  const scope = {
    prunable: true,
    hostIds: ["srv_on"],
    projectKeys: [live],
    groupKeys: GROUP_KEYS,
    readyHostIds: ["srv_on"],
  };
  const pruned = pruneCollapsedKeys(values, scope);
  assert.deepEqual(pruned.collapsedProjects, [live]);
});

test("a document within the cap is returned unchanged (no redundant save)", () => {
  const keys = keysOf("srv_gone", 10);
  const values = collapsedValues(keys);
  const scope = {
    prunable: true,
    hostIds: ["srv_here"],
    projectKeys: [],
    groupKeys: GROUP_KEYS,
    readyHostIds: ["srv_here"],
  };
  assert.equal(pruneCollapsedKeys(values, scope), values, "same object when nothing is pruned or capped");
});