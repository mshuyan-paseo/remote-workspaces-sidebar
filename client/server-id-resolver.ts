/**
 * Resolves this host instance's own `serverId` for the removal RPC pool.
 *
 * `client.paseo.hosts.list()` can reject or come back without a self id while
 * the daemon is still starting. Without a retry the pool entry stays
 * unidentified for the whole plugin lifetime, so it is only ever tried as a
 * last-resort executor instead of being preferred for its own host.
 *
 * The resolver runs a bounded loop of attempts with increasing delays.
 * `refresh()` re-runs that same bounded loop when the identity is still
 * unknown, which lets later RPC invocations lazily re-fetch after an initial
 * failure. Only one loop runs at a time and a late result after `cancel()` is
 * dropped.
 *
 * Pure TypeScript: no DOM, React Native, or Paseo imports, so the same module
 * runs inside the React Native client bundle and under `node --test`.
 */

export const DEFAULT_SERVER_ID_RETRY_DELAYS_MS: readonly number[] = [1000, 2000, 5000];

export interface ServerIdResolverOptions {
  /**
   * Returns the daemon's self `serverId`, or `null` when it is not available
   * yet. A rejected promise counts as "not available yet" as well.
   */
  fetchSelfServerId: () => Promise<string | null | undefined>;
  /** Called once with the first non-blank id; never called after `cancel()`. */
  onResolved: (serverId: string) => void;
  /** Delay before the Nth retry; one initial attempt plus one per entry. */
  retryDelaysMs?: readonly number[];
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface ServerIdResolver {
  /** Starts the bounded retry loop. No-op while a loop is running, after resolution, or after `cancel()`. */
  start(): void;
  /** Re-runs the bounded loop when the id is still unknown; otherwise a no-op. */
  refresh(): void;
  /** Stops retrying; a lookup that resolves afterwards is ignored. */
  cancel(): void;
  /** Whether a non-blank id has already been delivered to `onResolved`. */
  isResolved(): boolean;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function normalizeServerId(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

export function createServerIdResolver(options: ServerIdResolverOptions): ServerIdResolver {
  const retryDelaysMs = options.retryDelaysMs ?? DEFAULT_SERVER_ID_RETRY_DELAYS_MS;
  const sleep = options.sleep ?? defaultSleep;
  let resolved = false;
  let cancelled = false;
  let running = false;
  const controller = new AbortController();

  const run = async (): Promise<void> => {
    if (running || resolved || cancelled) return;
    running = true;
    try {
      for (let attempt = 0; ; attempt += 1) {
        let serverId: string | null = null;
        try {
          serverId = normalizeServerId(await options.fetchSelfServerId());
        } catch {
          // A rejected lookup is indistinguishable from "not available yet".
        }
        if (resolved || cancelled) return;
        if (serverId) {
          resolved = true;
          options.onResolved(serverId);
          return;
        }
        if (attempt >= retryDelaysMs.length) return;
        await sleep(retryDelaysMs[attempt]!, controller.signal);
        if (resolved || cancelled) return;
      }
    } finally {
      running = false;
    }
  };

  return {
    start() {
      void run();
    },
    refresh() {
      void run();
    },
    cancel() {
      cancelled = true;
      controller.abort();
    },
    isResolved() {
      return resolved;
    },
  };
}
