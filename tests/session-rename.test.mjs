import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_SESSION_TITLE_CHARS, isValidSessionAgentId, normalizeSessionRenameTitle, sessionRenameDraftState } from "../shared/session-rename.ts";
import { executeSessionRename, getRenameRpcPoolEntries, registerRenameRpcExecutor } from "../client/rename-rpc-pool.ts";

const ID = "123e4567-e89b-42d3-a456-426614174000";
const HOSTS = [{ serverId: "h1", label: "公司-pc", status: "online" }, { serverId: "h2", label: "家-pc", status: "online" }];
const HAS_RENAME = /agent\.update\.call|unknown plugin rpc/i;

test("R67/R222 session-rename: title trim, 1..200 host limit, blank/overlong/non-string rejected; quotes, line breaks and control characters are safe structured values", () => {
  assert.deepEqual(normalizeSessionRenameTitle("  \t修复发布计划\n "), { ok: true, title: "修复发布计划" });
  assert.equal(normalizeSessionRenameTitle("   \n ").code, "invalid_title");
  assert.equal(normalizeSessionRenameTitle(undefined).code, "invalid_title");
  assert.equal(normalizeSessionRenameTitle(42).code, "invalid_title");
  assert.equal(normalizeSessionRenameTitle("x".repeat(MAX_SESSION_TITLE_CHARS)).ok, true);
  assert.equal(normalizeSessionRenameTitle("x".repeat(MAX_SESSION_TITLE_CHARS + 1)).code, "title_too_long");
  // R222 Wave 2B: the public agents.ref.update API transports JSON values, never cmd.exe argv.
  // Windows ASCII double quotes, embedded line breaks and control bytes are no longer shell syntax.
  for (const raw of ['发布 "旗舰" 版本', "第一行\n第二行", "a\r\nb", "a\u0000b", "-LeadingDash & | 100% %PATH% ^ `$(x)`"]) {
    assert.deepEqual(normalizeSessionRenameTitle(`  ${raw}  `), { ok: true, title: raw });
  }
  assert.equal(isValidSessionAgentId(ID), true);
  for (const bad of ["-x", "abc", "123e4567-e89b-42d3-a456-42661417400Z", "--help", "123e4567-e89b-42d3-a456-426614174000 --name=x"]) assert.equal(isValidSessionAgentId(bad), false);
  assert.equal(sessionRenameDraftState("  原名  ", "原名").changed, false);
  assert.equal(sessionRenameDraftState("  新名  ", "原名").changed, true);
  assert.equal(sessionRenameDraftState("    ", "原名").valid, false);
  assert.equal(sessionRenameDraftState('  发布 "旗舰" 版本  ', "原名").valid, true);
  assert.equal(sessionRenameDraftState("第一行\n第二行", "原名").valid, true);
});

test("R67 session-rename: target-host-only routing uses exact executor, no relay/failover/retry; offline/old-plugin clear messages; transport uncertainty never resends", async () => {
  const root = {}; let h1Calls = 0; let h2Calls = 0;
  const reg1 = registerRenameRpcExecutor(async (input) => { h1Calls += 1; return { ok: true, code: "renamed", message: `h1:${input.title}` }; }, root);
  const reg2 = registerRenameRpcExecutor(async (input) => { h2Calls += 1; return { ok: true, code: "renamed", message: `h2:${input.title}` }; }, root);
  reg1.setServerId("h1"); reg2.setServerId("h2");
  const fallback = async () => { throw new Error("fallback must not be called when target pool exists"); };
  const input = { agentId: ID, title: "同名但不同主机" };
  assert.equal((await executeSessionRename({ targetServerId: "h1", hosts: HOSTS, poolEntries: getRenameRpcPoolEntries(root), fallbackInvoke: fallback, input })).message, "h1:同名但不同主机");
  assert.equal((await executeSessionRename({ targetServerId: "h2", hosts: HOSTS, poolEntries: getRenameRpcPoolEntries(root), fallbackInvoke: fallback, input })).message, "h2:同名但不同主机");
  assert.deepEqual([h1Calls, h2Calls], [1, 1], "same numeric/id-shaped session on two hosts never crosses");
  const off = await executeSessionRename({ targetServerId: "off", hosts: [...HOSTS, { serverId: "off", label: "离线机", status: "offline" }], poolEntries: getRenameRpcPoolEntries(root), fallbackInvoke: fallback, input });
  assert.equal(off.code, "offline"); assert.match(off.message, /离线/);
  const oldHosts = [{ serverId: "old", label: "旧版机", status: "online" }];
  const old = await executeSessionRename({ targetServerId: "old", hosts: oldHosts, poolEntries: getRenameRpcPoolEntries(root), fallbackInvoke: fallback, input });
  assert.equal(old.code, "unsupported"); assert.match(old.message, /插件版本过旧|尚未就绪/);
  let attempts = 0; const uncertain = await executeSessionRename({ targetServerId: "h2", hosts: HOSTS, poolEntries: [{ id: Symbol("x"), serverId: "h2", invoke: async () => { attempts += 1; throw new Error("Transport not connected"); } }], fallbackInvoke: fallback, input });
  assert.equal(attempts, 1, "single attempt only; never automatically resend"); assert.equal(uncertain.outcomeUnknown, true); assert.match(uncertain.message, /结果未知.*未自动重发/);
  const unknownRpc = await executeSessionRename({ targetServerId: "h2", hosts: HOSTS, poolEntries: [{ id: Symbol("y"), serverId: "h2", invoke: async () => { throw new Error("Unknown plugin rpc"); } }], fallbackInvoke: fallback, input });
  assert.equal(unknownRpc.code, "unsupported");
  assert.equal(HAS_RENAME.test("Unknown plugin rpc"), true);
  reg1.unregister(); reg2.unregister(); assert.equal(getRenameRpcPoolEntries(root).length, 0);
});
