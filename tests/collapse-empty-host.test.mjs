import assert from "node:assert/strict";
import test from "node:test";
import { createPreferenceSync } from "../client/preference-sync.ts";
import {
  applyPreferenceChange,
  buildCollapseKeyScope,
  defaultHostTreePreferences,
  hostIdOfProjectKey,
  pruneCollapsedKeys,
} from "../shared/preferences.ts";

// 钉住设计契约值（shared/preferences.ts 的 MAX_RETAINED_STALE_PROJECT_KEYS）。
// 不顶层导入该常量：旧代码尚无此导出，顶层导入会让整文件链接失败，
// 掩盖 C5 就绪判定本身的断言失败（先红证据需指向缺陷而非缺导出）。
const MAX_RETAINED_STALE_PROJECT_KEYS = 200;

/**
 * Regression for R4 [缺陷-P2 → C5]（deep-audit-r4 group3 §3.3，复现脚本
 * repro-empty-host-collapse.ts 的正式化）：0 项目的在线主机永远不进
 * arrivedHostIds → 永远不 ready → 其已删除项目的折叠键永久滞留。
 *
 * 根治：buildCollapseKeyScope 接受权威"空列表已确认"信号
 * （confirmedEmptyHostIds，来自 client/project-list-readiness.ts 的
 * projects.list 探测）；空列表也算已加载。另按派单核心不变量 3，为保留的
 * 失效键设置有界上限 MAX_RETAINED_STALE_PROJECT_KEYS。
 *
 * 状态模型见 fix-r4-20261211/design/remote-workspaces-sidebar.md §2/§3。
 * 键格式遵循真实 SDK 契约：JSON.stringify([hostId, id])。
 */
const projectKey = (hostId, id) => JSON.stringify([hostId, id]);
const unassignedKey = (hostId, id) => `__unassigned__:${hostId}:${projectKey(hostId, id)}`;

const GROUP_KEYS = ["pinned", "status:running", "status:done"];

function collapsedValues({ hosts = [], projects = [] }) {
  let values = defaultHostTreePreferences();
  for (const hostId of hosts) values = applyPreferenceChange(values, { type: "toggleHost", hostId });
  for (const key of projects) values = applyPreferenceChange(values, { type: "toggleProject", projectKey: key });
  return values;
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
async function untilIdle(sync) {
  for (let i = 0; i < 200 && sync.isPending(); i += 1) await settled();
  assert.equal(sync.isPending(), false, "the queue should drain");
}

// ---------------------------------------------------------------------------
// C5：空列表权威确认使 0 项目在线主机就绪
// ---------------------------------------------------------------------------

test("online host with a confirmed empty project list is ready; its stale keys are pruned (repro §2)", () => {
  const scope = buildCollapseKeyScope({
    hosts: [{ serverId: "H", status: "online" }],
    projects: [],
    projectGroups: [],
    groupKeys: GROUP_KEYS,
    confirmedEmptyHostIds: ["H"],
  });
  assert.equal(scope.prunable, true);
  assert.deepEqual([...scope.readyHostIds], ["H"], "an authoritatively empty list counts as loaded");
  const values = collapsedValues({ projects: [projectKey("H", "p1"), projectKey("H", "p2")] });
  const pruned = pruneCollapsedKeys(values, scope);
  assert.deepEqual(pruned.collapsedProjects, [], "both stale keys of the empty host are pruned");
});

test("without confirmation an empty online host still keeps its keys (R3 behavior preserved)", () => {
  const scope = buildCollapseKeyScope({
    hosts: [{ serverId: "H", status: "online" }],
    projects: [],
    projectGroups: [],
    groupKeys: GROUP_KEYS,
  });
  assert.deepEqual([...scope.readyHostIds], [], "no authoritative signal yet -> not ready");
  const values = collapsedValues({ projects: [projectKey("H", "p1")] });
  const pruned = pruneCollapsedKeys(values, scope);
  assert.deepEqual(pruned.collapsedProjects, [projectKey("H", "p1")], "conservatively kept");
});

test("an offline host is never ready even if it was confirmed empty earlier", () => {
  const scope = buildCollapseKeyScope({
    hosts: [{ serverId: "H", status: "offline" }],
    projects: [],
    projectGroups: [],
    groupKeys: GROUP_KEYS,
    confirmedEmptyHostIds: ["H"],
  });
  assert.deepEqual([...scope.readyHostIds], [], "reconnect must re-probe; offline is not ready");
  const values = collapsedValues({ projects: [projectKey("H", "p1")] });
  assert.deepEqual(pruneCollapsedKeys(values, scope).collapsedProjects, [projectKey("H", "p1")]);
});

test("a confirmed-empty host that regains projects stays ready through project refs", () => {
  const scope = buildCollapseKeyScope({
    hosts: [{ serverId: "H", status: "online" }],
    projects: [{ key: projectKey("H", "new"), hostId: "H" }],
    projectGroups: [],
    groupKeys: GROUP_KEYS,
    confirmedEmptyHostIds: [], // confirmation cleared once refs arrive
  });
  assert.deepEqual([...scope.readyHostIds], ["H"]);
  const values = collapsedValues({ projects: [projectKey("H", "p1"), projectKey("H", "new")] });
  assert.deepEqual(pruneCollapsedKeys(values, scope).collapsedProjects, [projectKey("H", "new")]);
});

test("multi-host mix: empty-confirmed A and ref-bearing B are both ready (repro §6)", () => {
  const scope = buildCollapseKeyScope({
    hosts: [
      { serverId: "A", status: "online" },
      { serverId: "B", status: "online" },
    ],
    projects: [{ key: projectKey("B", "b9"), hostId: "B" }],
    projectGroups: [],
    groupKeys: GROUP_KEYS,
    confirmedEmptyHostIds: ["A"],
  });
  assert.deepEqual([...scope.readyHostIds], ["A", "B"]);
  const values = collapsedValues({ projects: [projectKey("A", "a1"), projectKey("B", "b1")] });
  assert.deepEqual(pruneCollapsedKeys(values, scope).collapsedProjects, [], "both stale keys pruned");
});

test("a confirmed-empty host keeps its known unassigned placeholder keys (repro §4)", () => {
  // 0 项目主机仍可能有未归属工作区；其占位键在 projectKeys 中（已知）而保留，
  // 只有真正失效的普通键被裁剪。
  const scope = buildCollapseKeyScope({
    hosts: [{ serverId: "H", status: "online" }],
    projects: [],
    projectGroups: [{ key: projectKey("H", "pX"), metaHostId: "H" }],
    groupKeys: GROUP_KEYS,
    confirmedEmptyHostIds: ["H"],
  });
  assert.deepEqual([...scope.readyHostIds], ["H"]);
  const placeholder = unassignedKey("H", "pX");
  const values = collapsedValues({ projects: [placeholder, projectKey("H", "gone")] });
  const pruned = pruneCollapsedKeys(values, scope);
  assert.deepEqual(pruned.collapsedProjects, [placeholder], "known placeholder kept; stale regular key pruned");
});

test("just-emptied host: stale keys pruned on the first save after empty confirmation (repro §3)", async () => {
  // 只用 p1 一个键：transform 只裁剪保存副本、不改本地乐观文档（v0.7.3 既有
  // 语义），若初始含已裁剪键会在就绪态回退时从本地文档复活，干扰本条目断言。
  const initial = collapsedValues({ projects: [projectKey("H", "p1")] });
  let document = { revision: "r1", values: initial };
  const save = async (values, revision) => {
    if (revision !== document.revision) return false;
    document = { revision: `r${Number(document.revision.slice(1)) + 1}`, values };
    return true;
  };
  const hosts = [{ serverId: "H", status: "online" }];
  let projects = [{ key: projectKey("H", "p1"), hostId: "H" }];
  let confirmedEmptyHostIds = [];
  const sync = createPreferenceSync({
    getSettings: () => document,
    save,
    onChange: () => {},
    onConflict: () => assert.fail("no conflict expected"),
    settle: async () => {},
    transform: (values) => {
      const scope = buildCollapseKeyScope({ hosts, projects, projectGroups: [], groupKeys: GROUP_KEYS, confirmedEmptyHostIds });
      return scope.prunable ? pruneCollapsedKeys(values, scope) : values;
    },
  });

  // 1) p1 仍在：保存裁掉 gone，保留 p1。
  sync.submit({ type: "toggleGroup", groupKey: "pinned" });
  await untilIdle(sync);
  assert.deepEqual(document.values.collapsedProjects, [projectKey("H", "p1")]);

  // 2) 用户删光项目（store 变空），尚未确认：p1 的键保守保留。
  projects = [];
  sync.submit({ type: "toggleGroup", groupKey: "status:running" });
  await untilIdle(sync);
  assert.deepEqual(document.values.collapsedProjects, [projectKey("H", "p1")], "kept before confirmation");

  // 3) 探测确认空列表后的下一次保存：p1 的键被裁剪。
  confirmedEmptyHostIds = ["H"];
  sync.submit({ type: "toggleGroup", groupKey: "pinned" });
  await untilIdle(sync);
  assert.deepEqual(document.values.collapsedProjects, [], "pruned once the empty list is confirmed");
});

// ---------------------------------------------------------------------------
// 核心不变量 3（评审 S1 后）：确定失效的保留键有上界；目录内主机的键永不因上限淘汰
// 保护类别（离线/加载中主机、目录未应答）的完整用例见 collapse-cap-categories.test.mjs。
// ---------------------------------------------------------------------------

test("definitely-stale keys (removed host) are bounded by MAX_RETAINED_STALE_PROJECT_KEYS", () => {
  const total = MAX_RETAINED_STALE_PROJECT_KEYS + 50;
  const stale = Array.from({ length: total }, (_, i) => projectKey("srv_gone", `p${i}`));
  const values = collapsedValues({ projects: stale });
  // srv_gone 已不在主机目录中 → 确定失效，参与上限淘汰。
  const scope = { prunable: true, hostIds: ["srv_elsewhere"], projectKeys: [], groupKeys: GROUP_KEYS, readyHostIds: ["srv_elsewhere"] };
  const pruned = pruneCollapsedKeys(values, scope);
  assert.equal(pruned.collapsedProjects.length, MAX_RETAINED_STALE_PROJECT_KEYS, "removed host's stale keys are capped");
  // 淘汰最旧（数组前部），保留最新。
  assert.deepEqual(pruned.collapsedProjects, stale.slice(50));
});

test("the cap never drops known keys and keeps the newest stale keys", () => {
  const known = projectKey("srv_on", "live");
  const stale = Array.from({ length: MAX_RETAINED_STALE_PROJECT_KEYS + 5 }, (_, i) => projectKey("srv_gone", `p${i}`));
  const values = collapsedValues({ projects: [known, ...stale] });
  const scope = {
    prunable: true,
    hostIds: ["srv_on"],
    projectKeys: [known],
    groupKeys: GROUP_KEYS,
    readyHostIds: ["srv_on"],
  };
  const pruned = pruneCollapsedKeys(values, scope);
  assert.equal(pruned.collapsedProjects.length, MAX_RETAINED_STALE_PROJECT_KEYS + 1);
  assert.equal(pruned.collapsedProjects[0], known, "the existing project's key survives");
  assert.deepEqual(pruned.collapsedProjects.slice(1), stale.slice(5), "oldest stale keys dropped");
});

test("a document within the cap is returned unchanged (no redundant save)", () => {
  const stale = Array.from({ length: 10 }, (_, i) => projectKey("srv_gone", `p${i}`));
  const values = collapsedValues({ projects: stale });
  const scope = { prunable: true, hostIds: ["srv_elsewhere"], projectKeys: [], groupKeys: GROUP_KEYS, readyHostIds: ["srv_elsewhere"] };
  assert.equal(pruneCollapsedKeys(values, scope), values, "same object when nothing is pruned or capped");
});

test("unattributable keys also count toward the bound", () => {
  const total = MAX_RETAINED_STALE_PROJECT_KEYS + 3;
  const keys = Array.from({ length: total }, (_, i) => `not-a-project-key-${i}`);
  const values = collapsedValues({ projects: keys });
  const scope = { prunable: true, hostIds: ["srv_a"], projectKeys: [], groupKeys: GROUP_KEYS, readyHostIds: ["srv_a"] };
  const pruned = pruneCollapsedKeys(values, scope);
  assert.equal(pruned.collapsedProjects.length, MAX_RETAINED_STALE_PROJECT_KEYS);
  for (const key of pruned.collapsedProjects) assert.equal(hostIdOfProjectKey(key), null);
});