/**
 * Client-side logic for removing a project from the sidebar.
 *
 * Pure TypeScript: no DOM APIs, no React Native imports, so the same module
 * runs inside the React Native client bundle and under `node --test`.
 *
 * Why this exists: the sidebar view is contributed by one host's plugin
 * instance, so `useRpc(removeProjectRpc)` is bound to that single host. When
 * the bound host goes offline, every removal fails with "Transport not
 * connected" even though the target host is online. The fix routes the removal
 * through a shared pool of executors (see `removal-rpc-pool.ts`): try the
 * target host directly, then any other online host (which forwards via the
 * public `context.paseo.hosts.client(serverId)` route), and never contact a
 * host known to be offline.
 */

import {
  type RemoveProjectBlockedOutput,
  type RemoveProjectRpcInput,
  type RemoveProjectRpcInvoke,
  type RemoveProjectRpcOutput,
  type RemovalRpcPoolSnapshot,
  getRemovalRpcPoolEntries,
} from "./removal-rpc-pool.ts";
import {
  PROJECT_REMOVAL_BLOCKED_CODE,
  cleanRemovalErrorText,
  removalErrorCodeOf,
} from "../shared/removal-errors.ts";

const TRANSPORT_DISCONNECTED_PATTERN = /transport\s+not\s+connected/i;
const DAEMON_CONNECTION_LOST_CODE = "DAEMON_CONNECTION_LOST";
/** Inspect the error itself plus up to this many `cause` hops. */
const MAX_CAUSE_DEPTH = 4;
export const DEFAULT_REMOVAL_RETRY_DELAYS_MS: readonly number[] = [1000, 2000];

/** Identifies the synthesized candidate that wraps the caller's own `fallbackInvoke`. */
export const FALLBACK_CANDIDATE_ID: symbol = Symbol("removal-rpc-fallback");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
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

/** Error messages along the bounded `cause` chain (cycle-safe), closest first. */
function collectErrorMessages(error: unknown): string[] {
  if (typeof error === "string") return [error];
  const messages: string[] = [];
  const visited = new Set<unknown>();
  let current: unknown = error;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth += 1) {
    if (!isRecord(current) || visited.has(current)) break;
    visited.add(current);
    if (typeof current.message === "string" && current.message) messages.push(current.message);
    current = current.cause;
  }
  return messages;
}

function anyMessageMatches(error: unknown, patterns: readonly RegExp[]): boolean {
  const messages = collectErrorMessages(error);
  return patterns.some((pattern) => messages.some((message) => pattern.test(message)));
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

/** Thrown when every pool executor belongs to a host that is not online right now. */
export class NoOnlineRemovalExecutorError extends Error {
  readonly offlineLabels: readonly string[];
  readonly connectingLabels: readonly string[];

  constructor(offlineLabels: readonly string[], connectingLabels: readonly string[]) {
    const detail = [...connectingLabels.map((l) => `${l}（重连中）`), ...offlineLabels.map((l) => `${l}（离线）`)];
    super(
      detail.length > 0
        ? `当前没有在线的侧边栏插件宿主主机可用于执行移除（${detail.join("、")}）`
        : "当前没有在线的侧边栏插件宿主主机可用于执行移除",
    );
    this.name = "NoOnlineRemovalExecutorError";
    this.offlineLabels = offlineLabels;
    this.connectingLabels = connectingLabels;
  }
}

/** Structural check so a duplicate copy of the module in the shared runtime still matches. */
export function isNoOnlineRemovalExecutorError(error: unknown): error is NoOnlineRemovalExecutorError {
  if (error instanceof NoOnlineRemovalExecutorError) return true;
  return (
    isRecord(error) &&
    error.name === "NoOnlineRemovalExecutorError" &&
    Array.isArray(error.offlineLabels) &&
    Array.isArray(error.connectingLabels)
  );
}

/**
 * R222-R1 M01: structural guard for the recoverable blocked response. The RPC
 * output schema already validates this at the host boundary; the guard keeps
 * the pure client helpers safe under test doubles and mixed-version fallbacks.
 */
export function isProjectRemovalBlockedResult(value: unknown): value is RemoveProjectBlockedOutput {
  if (!isRecord(value)) return false;
  if (value.ok !== false || value.status !== "blocked" || value.code !== PROJECT_REMOVAL_BLOCKED_CODE) return false;
  if (typeof value.message !== "string" || !Array.isArray(value.warnings)) return false;
  return value.warnings.every(
    (warning) =>
      isRecord(warning) &&
      typeof warning.workspaceId === "string" &&
      typeof warning.message === "string" &&
      (warning.code === undefined || typeof warning.code === "string") &&
      (warning.pluginName === undefined || typeof warning.pluginName === "string"),
  );
}

export interface RemovalHostInfo {
  serverId: string;
  label?: string;
  status: string;
}

export interface RemovalCandidate {
  readonly id: symbol;
  readonly serverId: string | null;
  readonly isDirectTarget: boolean;
  readonly invoke: RemoveProjectRpcInvoke;
}

export interface RemovalCandidateInput {
  targetServerId: string;
  hosts: readonly RemovalHostInfo[];
  poolEntries: readonly RemovalRpcPoolSnapshot[];
  fallbackInvoke: RemoveProjectRpcInvoke;
}

function compareServerId(a: RemovalCandidate, b: RemovalCandidate): number {
  const left = a.serverId ?? "";
  const right = b.serverId ?? "";
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Orders this round's executors: the online target host first, then every
 * other online host by `serverId` (stable, code-point order), then entries whose
 * host identity is still unknown. Pool entries whose host is known to be
 * anything other than "online" are skipped entirely. An empty pool falls back
 * to the caller's own bound `fallbackInvoke`.
 */
export function selectRemovalCandidates(input: RemovalCandidateInput): RemovalCandidate[] {
  const { targetServerId, hosts, poolEntries, fallbackInvoke } = input;
  if (poolEntries.length === 0) {
    return [{ id: FALLBACK_CANDIDATE_ID, serverId: null, isDirectTarget: false, invoke: fallbackInvoke }];
  }

  const statusByServerId = new Map(hosts.map((host) => [host.serverId, host.status] as const));
  const direct: RemovalCandidate[] = [];
  const relays: RemovalCandidate[] = [];
  const unknown: RemovalCandidate[] = [];
  for (const entry of poolEntries) {
    if (entry.serverId === null) {
      unknown.push({ id: entry.id, serverId: null, isDirectTarget: false, invoke: entry.invoke });
      continue;
    }
    // Known offline / connecting / error hosts are never contacted.
    if (statusByServerId.get(entry.serverId) !== "online") continue;
    if (entry.serverId === targetServerId) {
      direct.push({ id: entry.id, serverId: entry.serverId, isDirectTarget: true, invoke: entry.invoke });
    } else {
      relays.push({ id: entry.id, serverId: entry.serverId, isDirectTarget: false, invoke: entry.invoke });
    }
  }
  relays.sort(compareServerId);
  return [...direct, ...relays, ...unknown];
}

/**
 * Messages raised by the plugin SDK's own RPC layer when an executor host
 * cannot be reached. These come from the SDK, not from this plugin's server,
 * so they carry no removal code and are matched by their stable English text.
 */
const EXECUTOR_UNAVAILABLE_PATTERNS: readonly RegExp[] = [
  /plugin\s+has\s+stopped/i,
  /paseo\s+host\s+is\s+disconnected/i,
  /paseo\s+client\s+is\s+released/i,
  /paseo\s+connection\s+changed/i,
  /unknown\s+(plugin\s+)?rpc/i,
  /rpc.*not\s+(found|registered|available)/i,
  /handler\s+not\s+found/i,
];

/**
 * RWS-1 (dispatch 100-D): the host's 30s invoke RPC cap rejects a slow removal with
 * this bare text (it carries no removal code). The host does NOT cancel the invoke
 * handler, so the removal may still complete in the background — an unknown outcome.
 * It must never fail over / resend, and the user gets the REQ-04 refresh-and-verify hint.
 */
const HOST_RPC_TIMEOUT_PATTERN = /plugin\s+rpc\s+timed\s+out/i;

/**
 * Decides whether to try the next executor after `error`.
 *
 * A coded failure (`[RWS_*]`, see `shared/removal-errors.ts`) is classified
 * by its code alone: a broken local daemon always fails over, an unavailable
 * route only when the failing candidate was a forwarding relay, and a target
 * rejection or a post-send timeout is final because another path cannot help
 * or the request may already have been applied.
 *
 * G3-03: a transport disconnect (`isTransportDisconnectedError`) is treated as
 * "the request may already have been sent and applied" — an UNKNOWN outcome.
 * It never fails over to another executor (resending an irreversible removal
 * that may have taken effect could double-apply it); the caller surfaces a
 * "refresh and verify" hint instead. Only pre-connection executor-unavailable
 * signals (the handler never ran, so nothing was sent) fail over. Bare prose
 * from a downgraded pre-0.7.1 server is an unknown failure and never fails over.
 */
export function shouldFailoverToNextCandidate(error: unknown, isDirectTarget: boolean): boolean {
  const code = removalErrorCodeOf(error);
  if (code) {
    switch (code) {
      case "RWS_LOCAL_DAEMON_UNAVAILABLE":
        return true;
      case "RWS_ROUTE_UNAVAILABLE":
        return !isDirectTarget;
      default:
        return false;
    }
  }
  // RWS-1: a host RPC timeout is an unknown outcome — never fail over / resend.
  if (anyMessageMatches(error, [HOST_RPC_TIMEOUT_PATTERN])) return false;
  if (anyMessageMatches(error, EXECUTOR_UNAVAILABLE_PATTERNS)) return true;
  return false;
}

export interface ExecuteProjectRemovalOptions {
  targetServerId: string;
  projectId: string;
  /**
   * R222-R1 M01: omitted/false is the official safety-check attempt. true is
   * sent only after the user explicitly confirms the blocked-warning step.
   */
  force?: boolean;
  /** Used only when `getHosts()` has no entry for the target host. */
  hostOnline: boolean;
  getHosts: () => readonly RemovalHostInfo[];
  getPoolEntries?: () => readonly RemovalRpcPoolSnapshot[];
  /** The caller's own bound `useRpc` invoke; used when the pool is empty. */
  fallbackInvoke: RemoveProjectRpcInvoke;
  retryDelaysMs?: readonly number[];
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  isCancelled?: () => boolean;
  signal?: AbortSignal;
  onRetrying?: (attempt: number, totalRetries: number) => void;
  /** Called right before a round starts trying its candidates. */
  onAttempting?: () => void;
}

function statusOf(hosts: readonly RemovalHostInfo[], serverId: string | null): string | undefined {
  if (serverId === null) return undefined;
  return hosts.find((host) => host.serverId === serverId)?.status;
}

/**
 * Runs the removal through the shared executor pool with failover and bounded
 * reconnect retries. Each round re-reads hosts and pool entries, tries the
 * candidates in order, and only retries when the target host is online and the
 * failure looks transient (a transport drop or a pool host that is still
 * connecting). Everything else is rethrown immediately.
 */
export async function executeProjectRemoval(
  options: ExecuteProjectRemovalOptions,
): Promise<RemoveProjectRpcOutput> {
  const retryDelaysMs = options.retryDelaysMs ?? DEFAULT_REMOVAL_RETRY_DELAYS_MS;
  const sleep = options.sleep ?? defaultSleep;
  const isCancelled = () => Boolean(options.signal?.aborted || options.isCancelled?.());
  const getPoolEntries = options.getPoolEntries ?? getRemovalRpcPoolEntries;
  const input: RemoveProjectRpcInput = {
    serverId: options.targetServerId,
    projectId: options.projectId,
    ...(options.force === true ? { force: true } : {}),
  };

  let lastError: unknown;
  for (let round = 0; ; round += 1) {
    const hosts = options.getHosts();
    const poolEntries = getPoolEntries();
    const targetHost = hosts.find((host) => host.serverId === options.targetServerId);
    const targetOnline = targetHost ? targetHost.status === "online" : options.hostOnline;
    const candidates = selectRemovalCandidates({
      targetServerId: options.targetServerId,
      hosts,
      poolEntries,
      fallbackInvoke: options.fallbackInvoke,
    });

    let allowRetry: boolean;
    if (candidates.length > 0) {
      options.onAttempting?.();
      for (const candidate of candidates) {
        try {
          return await candidate.invoke(input);
        } catch (error) {
          // G3-03: a transport disconnect is an unknown outcome (request may have been applied) and
          // is rethrown immediately — never failover-resend, never retry. Only pre-connection
          // executor-unavailable / coded route failures fail over to the next candidate.
          if (!shouldFailoverToNextCandidate(error, candidate.isDirectTarget)) throw error;
          lastError = error;
          if (isCancelled()) throw lastError;
        }
      }
      // A host that is still "connecting" may come back and become a usable relay.
      const hasConnectingPoolHost = poolEntries.some(
        (entry) => statusOf(hosts, entry.serverId) === "connecting",
      );
      allowRetry = hasConnectingPoolHost;
    } else {
      // Pool is non-empty but none of its known hosts is online right now.
      const seen = new Set<string>();
      const offlineLabels: string[] = [];
      const connectingLabels: string[] = [];
      for (const entry of poolEntries) {
        if (entry.serverId === null) continue;
        const host = hosts.find((h) => h.serverId === entry.serverId);
        if (host?.status === "online") continue;
        const label = host?.label || entry.serverId;
        if (seen.has(label)) continue;
        seen.add(label);
        if (host?.status === "connecting") connectingLabels.push(label);
        else offlineLabels.push(label);
      }
      lastError = new NoOnlineRemovalExecutorError(offlineLabels, connectingLabels);
      // Fast-fail when every pool host is definitively offline; only wait for reconnecting ones.
      allowRetry = connectingLabels.length > 0;
    }

    const retriesLeft = round < retryDelaysMs.length;
    if (!allowRetry || !retriesLeft || targetOnline !== true || isCancelled()) throw lastError;

    const attempt = round + 1;
    options.onRetrying?.(attempt, retryDelaysMs.length);
    await sleep(retryDelaysMs[round], options.signal);
    if (isCancelled()) throw lastError;
  }
}

export interface ProjectRemovalErrorContext {
  /** Whether the host that owns the project is currently online. */
  hostOnline: boolean;
  /** Live host list; only `label` and `status` are read. */
  hosts: readonly { label: string; status: string }[];
}

/**
 * Turns a removal failure into a message for the toast and the popover.
 * Transport and "no online executor" failures get Chinese diagnostics that
 * describe what to do next without pointing at any host-switching UI; any
 * other error is surfaced as-is.
 */
export function formatProjectRemovalError(
  error: unknown,
  context: ProjectRemovalErrorContext,
): string {
  if (
    context.hostOnline === false &&
    (isTransportDisconnectedError(error) || isNoOnlineRemovalExecutorError(error))
  ) {
    return "目标主机当前离线，无法执行移除操作。请待目标主机恢复在线后重试，或点击下方复制 CLI 命令在目标主机执行。";
  }

  if (isNoOnlineRemovalExecutorError(error)) {
    const detail: string[] = [];
    if (error.connectingLabels.length > 0) detail.push(`重连中：${error.connectingLabels.join("、")}`);
    if (error.offlineLabels.length > 0) detail.push(`离线：${error.offlineLabels.join("、")}`);
    const suffix = "请待任一已安装本插件的主机恢复在线后重试，或点击下方复制 CLI 命令在目标主机执行。";
    return detail.length > 0
      ? `当前没有在线的侧边栏插件宿主主机可用于执行移除（${detail.join("；")}）。${suffix}`
      : `当前没有在线的侧边栏插件宿主主机可用于执行移除。${suffix}`;
  }

  if (isTransportDisconnectedError(error)) {
    // G3-03: the request may already have been sent and applied before the transport dropped.
    // The outcome is unknown and nothing is resent automatically — ask the user to refresh and verify.
    return "移除请求可能已发出但连接中断，结果未知，未自动重发。请刷新核对项目状态后再决定是否重试，或点击下方复制 CLI 命令在目标主机执行。";
  }

  // RWS-1: a bare host "Plugin RPC timed out" means the removal may still be running
  // in the background (the host does not cancel invoke handlers). Treat it as an
  // unknown outcome (REQ-04): never resend, ask the user to refresh and verify.
  if (anyMessageMatches(error, [HOST_RPC_TIMEOUT_PATTERN])) {
    return "移除项目响应超时，远端执行结果未知，未自动重发，请刷新核对项目状态。";
  }

  // Server failures reach the user without transport wrapping or codes.
  return cleanRemovalErrorText(error);
}
