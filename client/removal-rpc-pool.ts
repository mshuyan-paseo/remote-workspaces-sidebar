/**
 * Shared pool of `removeProject` RPC executors across host plugin instances.
 *
 * Paseo loads the same plugin for every online host into one JS runtime, and
 * each `contribute(client)` call receives a `client.rpc` bound to its own host
 * daemon. The pool lets any sidebar instance borrow another online host's
 * executor when its own host goes offline.
 *
 * Pure TypeScript: no DOM, React Native, or Paseo internals. The pool hangs off
 * `root[REMOVAL_RPC_POOL_KEY]` (a `Symbol.for` key on `globalThis` by default) so
 * every copy of the module in the shared runtime sees the same registry.
 */

export const REMOVAL_RPC_POOL_KEY: symbol = Symbol.for(
  "paseo.plugin.remote-workspaces-sidebar.removal-rpc-pool.v1",
);

import type { RemoveProjectRpcInput, RemoveProjectRpcOutput } from "../shared/contracts.ts";

export type {
  RemoveProjectBlockedOutput,
  RemoveProjectBlockedWarning,
  RemoveProjectRpcInput,
  RemoveProjectRpcOutput,
  RemoveProjectSucceededOutput,
} from "../shared/contracts.ts";

export type RemoveProjectRpcInvoke = (input: RemoveProjectRpcInput) => Promise<RemoveProjectRpcOutput>;

export interface RemovalRpcPoolSnapshot {
  readonly id: symbol;
  readonly serverId: string | null;
  readonly invoke: RemoveProjectRpcInvoke;
}

export interface RemovalRpcRegistration {
  setServerId(serverId: string): void;
  unregister(): void;
}

interface MutablePoolEntry {
  serverId: string | null;
  invoke: RemoveProjectRpcInvoke;
}

type PoolMap = Map<symbol, MutablePoolEntry>;

function readPool(root: Record<PropertyKey, unknown>): PoolMap | undefined {
  return root[REMOVAL_RPC_POOL_KEY] as PoolMap | undefined;
}

function ensurePool(root: Record<PropertyKey, unknown>): PoolMap {
  const existing = readPool(root);
  if (existing) return existing;
  const pool: PoolMap = new Map();
  root[REMOVAL_RPC_POOL_KEY] = pool;
  return pool;
}

/**
 * Registers this host instance's executor. `serverId` stays `null` until the
 * async host identity lookup resolves; unknown entries are still usable as a
 * last-resort candidate.
 */
export function registerRemovalRpcExecutor(
  invoke: RemoveProjectRpcInvoke,
  root: Record<PropertyKey, unknown> = globalThis,
): RemovalRpcRegistration {
  const pool = ensurePool(root);
  const id = Symbol("removal-rpc-executor");
  const entry: MutablePoolEntry = { serverId: null, invoke };
  pool.set(id, entry);
  return {
    setServerId(serverId: string): void {
      const trimmed = serverId.trim();
      // Ignore blank ids and never resurrect an entry that was unregistered.
      if (!trimmed || pool.get(id) !== entry) return;
      entry.serverId = trimmed;
    },
    unregister(): void {
      pool.delete(id);
    },
  };
}

/** Immutable snapshots in registration order; later `setServerId` calls do not mutate them. */
export function getRemovalRpcPoolEntries(
  root: Record<PropertyKey, unknown> = globalThis,
): RemovalRpcPoolSnapshot[] {
  const pool = readPool(root);
  if (!pool) return [];
  const snapshots: RemovalRpcPoolSnapshot[] = [];
  for (const [id, entry] of pool) {
    snapshots.push(Object.freeze({ id, serverId: entry.serverId, invoke: entry.invoke }));
  }
  return snapshots;
}
