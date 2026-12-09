/**
 * Client-side helpers for removing a project from the sidebar.
 *
 * Pure TypeScript only: no DOM APIs, no React Native imports, so the same
 * module runs inside the React Native client bundle and under `node --test`.
 *
 * Background: `useRpc(removeProjectRpc)` is bound to the single sidebar host.
 * When that host goes offline, or the mobile app resumes from background before
 * its WebSocket has reconnected, the RPC rejects with a transport-level
 * "Transport not connected" error without ever reaching an online daemon.
 */

const TRANSPORT_DISCONNECTED_PATTERN = /transport\s+not\s+connected/i;
const DAEMON_CONNECTION_LOST_CODE = "DAEMON_CONNECTION_LOST";
/** Inspect the error itself plus up to this many `cause` hops. */
const MAX_CAUSE_DEPTH = 4;
export const DEFAULT_REMOVAL_RETRY_DELAYS_MS: readonly number[] = [1000, 2000];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Whether `error` (or a bounded chain of `error.cause`) reports that the
 * sidebar host transport was disconnected. The depth bound and the visited set
 * together guard against cyclic `cause` chains.
 */
export function isTransportDisconnectedError(error: unknown): boolean {
  const visited = new Set<unknown>();
  let current: unknown = error;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth += 1) {
    if (!isRecord(current) || visited.has(current)) return false;
    visited.add(current);
    if (typeof current.message === "string" && TRANSPORT_DISCONNECTED_PATTERN.test(current.message)) {
      return true;
    }
    if (current.code === DAEMON_CONNECTION_LOST_CODE) return true;
    current = current.cause;
  }
  return false;
}

export interface ProjectRemovalRetryOptions<T> {
  /** Performs the actual removal; called again on each retry. */
  invoke: () => Promise<T>;
  /** Whether the host that owns the project is currently online. */
  hostOnline: boolean;
  /** Delays before each retry; one entry per retry. Defaults to [1000, 2000]. */
  retryDelaysMs?: readonly number[];
  sleep?: (ms: number) => Promise<void>;
  /** Returns true once the caller no longer wants the result (e.g. unmounted). */
  isCancelled?: () => boolean;
  /** Called with the 1-based retry attempt and the total number of retries. */
  onRetrying?: (attempt: number, totalRetries: number) => void;
}

/**
 * Runs `invoke`, retrying only when the failure is a transport disconnect and
 * the target host is online. A genuine business error, or an offline target
 * host, is rethrown immediately without retrying.
 *
 * Retries are abandoned (and the last transport error rethrown) as soon as
 * `isCancelled()` returns true.
 */
export async function executeProjectRemovalWithRetry<T>(
  options: ProjectRemovalRetryOptions<T>,
): Promise<T> {
  const retryDelaysMs = options.retryDelaysMs ?? DEFAULT_REMOVAL_RETRY_DELAYS_MS;
  const sleep = options.sleep ?? defaultSleep;
  const isCancelled = options.isCancelled ?? (() => false);

  let lastError: unknown;
  try {
    return await options.invoke();
  } catch (error) {
    if (!isTransportDisconnectedError(error) || options.hostOnline !== true) throw error;
    lastError = error;
  }

  for (let attempt = 1; attempt <= retryDelaysMs.length; attempt += 1) {
    if (isCancelled()) throw lastError;
    options.onRetrying?.(attempt, retryDelaysMs.length);
    await sleep(retryDelaysMs[attempt - 1]);
    if (isCancelled()) throw lastError;
    try {
      return await options.invoke();
    } catch (error) {
      if (!isTransportDisconnectedError(error) || options.hostOnline !== true) throw error;
      lastError = error;
    }
  }
  throw lastError;
}

export interface ProjectRemovalErrorContext {
  /** Whether the host that owns the project is currently online. */
  hostOnline: boolean;
  /** Live host list; only `label` and `status` are read. */
  hosts: readonly { label: string; status: string }[];
}

/**
 * Turns a removal failure into a message for the toast and the popover.
 * Transport disconnects get a Chinese diagnostic that names the offline hosts
 * and points at the sidebar host setting; any other error is surfaced as-is.
 */
export function formatProjectRemovalError(
  error: unknown,
  context: ProjectRemovalErrorContext,
): string {
  if (!isTransportDisconnectedError(error)) {
    return error instanceof Error && error.message ? error.message : String(error);
  }

  const offlineLabels = context.hosts
    .filter((host) => host.status !== "online")
    .map((host) => host.label);

  if (context.hostOnline === true && offlineLabels.length > 0) {
    return (
      `当前侧边栏绑定的宿主主机连接已断开（离线主机：${offlineLabels.join("、")}），` +
      "无法转发移除请求。请到「设置 → 侧边栏」将「主机与项目」切换到在线主机后重试，" +
      "或点击下方复制 CLI 命令在目标主机执行。"
    );
  }
  return (
    "当前侧边栏宿主的连接已断开，请稍候重试，或到「设置 → 侧边栏」切换到在线宿主主机，" +
    "也可复制下方 CLI 命令在目标主机执行。"
  );
}
