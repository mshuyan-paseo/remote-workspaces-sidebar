/** R67: target-host-only RPC executor pool for session rename. Never forwards to a relay host. */
import type { RenameSessionRpcInput, RenameSessionRpcOutput } from "../shared/session-rename.ts";

const RENAME_POOL_KEY = Symbol.for("paseo.plugin.remote-workspaces-sidebar.rename-rpc-pool.v1");
export type RenameSessionInvoke = (input: RenameSessionRpcInput) => Promise<RenameSessionRpcOutput>;
/** Adapter for the Zod-wider output inferred from the public plugin RPC contract. */
export function asRenameSessionInvoke(raw: (input: RenameSessionRpcInput) => Promise<unknown>): RenameSessionInvoke {
  return async (input) => await raw(input) as RenameSessionRpcOutput;
}
export interface RenamePoolSnapshot { readonly id: symbol; readonly serverId: string | null; readonly invoke: RenameSessionInvoke }
interface Entry { serverId: string | null; invoke: RenameSessionInvoke }
type Pool = Map<symbol, Entry>;
function pool(root: Record<PropertyKey, unknown>): Pool {
  return (root[RENAME_POOL_KEY] as Pool | undefined) ?? (root[RENAME_POOL_KEY] = new Map<symbol, Entry>());
}
export function registerRenameRpcExecutor(invoke: RenameSessionInvoke, root: Record<PropertyKey, unknown> = globalThis): { setServerId(id: string): void; unregister(): void } {
  const map = pool(root); const id = Symbol("rename-rpc-executor"); const entry: Entry = { serverId: null, invoke }; map.set(id, entry);
  return {
    setServerId(serverId: string) { const trimmed = serverId.trim(); if (trimmed && map.get(id) === entry) entry.serverId = trimmed; },
    unregister() { map.delete(id); },
  };
}
export function getRenameRpcPoolEntries(root: Record<PropertyKey, unknown> = globalThis): RenamePoolSnapshot[] {
  const map = pool(root); return [...map].map(([id, entry]) => Object.freeze({ id, serverId: entry.serverId, invoke: entry.invoke }));
}

export interface RenameHost { readonly serverId: string; readonly label?: string; readonly status: string }

function failed(message: string, code: RenameSessionRpcOutput["code"] = "failed", outcomeUnknown = false): RenameSessionRpcOutput {
  return { ok: false, code, message, ...(outcomeUnknown ? { outcomeUnknown: true } : {}) };
}

/** Resolve and invoke ONLY the exact target host's registered plugin executor. Single attempt, no failover/retry. */
export async function executeSessionRename(options: {
  targetServerId: string;
  hosts: readonly RenameHost[];
  poolEntries?: readonly RenamePoolSnapshot[];
  fallbackInvoke: RenameSessionInvoke;
  input: RenameSessionRpcInput;
}): Promise<RenameSessionRpcOutput> {
  const { targetServerId, hosts, input } = options;
  const host = hosts.find((entry) => entry.serverId === targetServerId);
  if (!host || host.status !== "online") {
    return failed(`目标主机${host?.label ? `「${host.label}」` : ""}当前离线，无法重命名会话。请等待主机重新上线后重试；您的输入已保留。`, "offline");
  }
  const entries = options.poolEntries ?? getRenameRpcPoolEntries();
  let invoke: RenameSessionInvoke | undefined;
  if (entries.length === 0) invoke = options.fallbackInvoke;
  else invoke = entries.find((entry) => entry.serverId === targetServerId)?.invoke;
  if (!invoke) return failed("目标主机的插件版本过旧或尚未就绪，不支持重命名会话。请更新该主机上的侧边栏插件后重试；您的输入已保留。", "unsupported");
  try {
    const result = await invoke(input);
    if (!result || typeof result !== "object" || typeof result.ok !== "boolean") return failed("重命名失败：主机返回了无法识别的结果。请稍后重试。");
    return result;
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error ?? "");
    if (/plugin rpc timed out/i.test(text)) return failed("重命名请求超时，结果未知，未自动重发。请先核对会话标题是否已更新，再决定是否重试。", "timeout", true);
    if (/transport.*(disconnected|not connected)|connection (changed|lost|closed)|paseo connection changed/i.test(text)) return failed("重命名请求可能已发出但连接中断，结果未知，未自动重发。请先核对会话标题是否已更新，再决定是否重试。", "unknown_outcome", true);
    if (/unknown\s+(plugin\s+)?rpc|rpc.*not\s+(found|registered|available)|handler\s+not\s+found|plugin has stopped|paseo host is disconnected|paseo client is released/i.test(text)) return failed("目标主机的插件版本过旧或尚未就绪，不支持重命名会话。请更新该主机上的侧边栏插件后重试；您的输入已保留。", "unsupported");
    return failed("无法连接目标主机上的插件执行重命名，请确认该主机在线且插件运行正常后重试；您的输入已保留。");
  }
}
