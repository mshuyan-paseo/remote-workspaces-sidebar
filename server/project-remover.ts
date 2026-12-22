import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { connect as netConnect } from "node:net";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { WebSocket as NodeWebSocket } from "ws";
import {
  RemovalError,
  type RemovalErrorCode,
  removalErrorCodeOf,
  stripRemovalCode,
  toRemovalError,
} from "../shared/removal-errors.ts";
import {
  isLocalListenTarget,
  parseLocalListenTarget,
  resolvePaseoHome as sharedResolvePaseoHome,
  splitListenCandidates,
} from "./local-daemon-connection.ts";

/**
 * A2-RWS-3 / RWS-1: handshake, route-open and inner-handshake budget. These phases
 * are pure transport/routing and must fail fast so another executor can be tried.
 * Tightened (dispatch 100-D) so connect/handshake + remove-response stays strictly
 * under the host's 30s invoke RPC cap: 5s + 22s = 27s <= 28s.
 *
 * RWS-F1 (dispatch 102-B): per-phase budgets alone are NOT enough — the real chain
 * stacks several serial 5s phases (connect, stale-fallback connect, hello,
 * route-open, inner hello) before the 22s remove wait, so the worst-case sum can
 * exceed the host cap. Every phase is therefore ALSO clamped to the remaining time
 * of the single overall deadline below (`DEFAULT_OVERALL_BUDGET_MS`).
 */
export const DEFAULT_TIMEOUT_MS = 5_000;
/**
 * A2-RWS-3 / RWS-1: budget for waiting on the `project.remove.response` ONLY.
 * Removing a project archives its workspaces on the target and can legitimately
 * outlast a handshake. Once the request is sent, a timeout still reports the
 * outcome as unknown (`RWS_RESPONSE_TIMEOUT`) and the request is NEVER resent.
 *
 * RWS-1 (dispatch 100-D): the host rejects an invoke RPC at 30s with a bare
 * "Plugin RPC timed out" and does NOT cancel the handler, so this budget must stay
 * strictly under 30s for the structured RWS_RESPONSE_TIMEOUT to reach the client
 * first. 22s leaves headroom for the connect/handshake phases within 28s.
 */
export const DEFAULT_REMOVE_TIMEOUT_MS = 22_000;
/**
 * RWS-F1 (dispatch 102-B): ONE absolute deadline for the WHOLE removeProjectOnHost
 * call, shared by every async wait phase (connect, stale-fallback connect, hello,
 * route-open, inner hello, remove response). The host rejects an invoke RPC at 30s
 * with a bare "Plugin RPC timed out" and does NOT cancel the handler, so the total
 * budget must stay strictly under 30s no matter how the phases stack: 27s < 30s.
 * Each phase waits at most `min(phaseBudget, remaining)`; once the budget is
 * exhausted the call throws the structured code of the phase it reached (pre-send
 * RWS_LOCAL_DAEMON_UNAVAILABLE / RWS_ROUTE_UNAVAILABLE, post-send
 * RWS_RESPONSE_TIMEOUT) so the structured error always beats the host cap.
 * An explicit `options.timeoutMs` keeps its custom (test) behavior: it overrides
 * BOTH phase budgets and serves as the overall budget of the call.
 */
export const DEFAULT_OVERALL_BUDGET_MS = 27_000;

interface DaemonPidInfo {
  listen?: string;
  /** #13415: private local IPC endpoint of the owner listener (random per daemon start). */
  ownerEndpoint?: string;
  serverId?: string;
}

interface RemoveProjectOptions {
  serverId: string;
  projectId: string;
  paseoHome?: string;
  timeoutMs?: number;
}

interface EnvelopeMessage {
  type?: unknown;
  message?: {
    type?: unknown;
    payload?: Record<string, unknown>;
  };
  reason?: unknown;
}

/** Expands `~` and resolves the active Paseo home directory (shared module). */
export function resolvePaseoHome(env: Record<string, string | undefined> = process.env): string {
  return sharedResolvePaseoHome(env);
}

/**
 * How this plugin reaches the executor host's own daemon.
 *
 * Paseo accepts direct loopback TCP or a local IPC channel (Unix socket /
 * Windows named pipe). Non-loopback LAN or Tailscale addresses are refused
 * before dialing so local daemon connections never leave this machine.
 */
export interface DaemonEndpoint {
  /** WebSocket URL handed to the socket constructor. */
  readonly url: string;
  /** Unix socket path or Windows named pipe; when set the socket dials IPC. */
  readonly socketPath?: string;
  /** True only when the bytes never leave this machine (loopback or IPC). */
  readonly local: boolean;
  /** True for the #13415 `ownerEndpoint` private IPC channel. */
  readonly isOwnerIpc?: boolean;
}

/**
 * Validates the optional `ownerEndpoint` a #13415 daemon records in `paseo.pid`.
 *
 * Only genuine local IPC is accepted: a Windows named pipe (`\\.\pipe\…` or
 * `pipe://…`) or an absolute Unix socket path (`/…` or `unix:///…`). Remote UNC
 * hosts, directory traversal, relative socket paths, TCP/relay/SSH targets and
 * malformed values all return `null` so the caller falls back to the legacy
 * listen track — a non-local endpoint is never dialed.
 */
export function resolveOwnerEndpoint(raw: string): DaemonEndpoint | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const target = parseLocalListenTarget(trimmed);
  if (!target || target.kind !== "socket" || !target.socketPath || !target.local) return null;
  const socketPath = target.socketPath;
  if (target.url === "ws://localhost/ws") {
    // Windows named pipe: strip the optional \\.\pipe\ prefix, then refuse an
    // empty name, traversal, slashes and UNC-like shapes.
    const prefix = "\\\\.\\pipe\\";
    const name = socketPath.startsWith(prefix) ? socketPath.slice(prefix.length) : socketPath;
    if (!name || name.includes("/") || name.includes("..") || name.startsWith("\\")) return null;
  } else {
    // Unix domain socket: an absolute POSIX path without traversal segments.
    if (!socketPath.startsWith("/") || socketPath.split("/").includes("..")) return null;
  }
  return { url: "ws://localhost/ws", socketPath, local: true, isOwnerIpc: true };
}

/**
 * Wildcard bind addresses accept loopback connections but are not themselves
 * valid connect targets on every platform, so they map to their loopback
 * counterpart exactly like Paseo's own `resolvePrimaryLoopbackTarget` does.
 */
const WILDCARD_TO_LOOPBACK_HOST: ReadonlyMap<string, string> = new Map([
  ["0.0.0.0", "127.0.0.1"],
  ["[::]", "[::1]"],
]);

/**
 * Converts Paseo's `paseo.pid` `listen` value into a concrete dial target.
 *
 * The address grammar (host:port, `tcp://`, `ws(s)://`, `unix://`, `pipe://`,
 * `\\.\pipe\…`) is parsed by Paseo's own `parseHostTarget`, so this plugin
 * never guesses about a form Paseo accepts. Wildcard binds are rewritten to
 * loopback before the locality check, because that is how Paseo's own client
 * reaches a daemon that listens on every interface.
 */
export function resolveDaemonEndpoint(listen: string): DaemonEndpoint {
  const trimmed = listen.trim();
  if (!trimmed) {
    throw new Error("本机 Paseo daemon 监听地址为空");
  }

  const target = parseLocalListenTarget(trimmed);
  if (!target || target.kind !== "socket") {
    throw new Error(`不支持的 daemon 监听目标：${trimmed}`);
  }
  if (target.socketPath) {
    return { url: target.url, socketPath: target.socketPath, local: true };
  }

  const parsed = new URL(target.url);
  // `URL.hostname` is lower-cased and keeps IPv6 brackets, so `[::]` matches as-is.
  const loopbackHost = WILDCARD_TO_LOOPBACK_HOST.get(parsed.hostname);
  if (loopbackHost) {
    parsed.hostname = loopbackHost;
  }
  const url = parsed.toString();
  return {
    url,
    local: isLocalListenTarget(url),
  };
}

/**
 * Multi-listen aware resolution (dispatch 27): Paseo records comma-separated
 * listen addresses (e.g. cage "127.0.0.1:6767,127.0.0.1:6768"). Split through the
 * shared module and pick the first LOCAL candidate; when none is local, return
 * the first parsed endpoint so the caller can describe the non-local refusal.
 */
function resolveListenEndpoint(listen: string): DaemonEndpoint {
  const candidates = splitListenCandidates(listen);
  if (candidates.length === 0) return resolveDaemonEndpoint(listen);
  let first: DaemonEndpoint | null = null;
  for (const candidate of candidates) {
    let endpoint: DaemonEndpoint;
    try {
      endpoint = resolveDaemonEndpoint(candidate);
    } catch {
      continue;
    }
    if (!first) first = endpoint;
    if (endpoint.local) return endpoint;
  }
  return first ?? resolveDaemonEndpoint(listen);
}

/**
 * The reason a removal cannot run against a non-loopback daemon. Local daemon
 * connections never dial LAN/Tailscale addresses, so failing early with an
 * actionable hint avoids hanging or leaking requests off-host.
 */
export function describeNonLoopbackEndpoint(endpoint: DaemonEndpoint, projectId: string): string {
  let host = endpoint.url;
  try {
    host = new URL(endpoint.url).host;
  } catch {
    // Keep the raw target when the URL is unusual.
  }
  return (
    `本机 Paseo daemon 监听在非环回地址 ${host}，当前仅允许通过环回或本地 IPC 连接本机 daemon，` +
    `请把 daemon 监听改为环回（如 127.0.0.1）或本地 pipe/socket，` +
    `或在该主机执行 paseo project delete ${projectId}。`
  );
}

/** Formats daemon/transport errors cleanly while redacting any sensitive tokens. */
export function formatRemovalError(
  error: unknown,
  targetServerId: string,
  sensitiveTokens: readonly string[] = [],
): string {
  let message = error instanceof Error ? error.message : String(error);
  for (const token of sensitiveTokens) {
    if (token) {
      message = message.replaceAll(token, "[REDACTED]");
    }
  }
  message = message.replace(/"token"\s*:\s*"[^"]*"/gi, '"token":"[REDACTED]"');
  if (!message.trim()) {
    return `移除目标主机 ${targetServerId} 上的项目失败`;
  }
  return message;
}

async function readDaemonPid(paseoHome: string): Promise<DaemonPidInfo> {
  const pidPath = join(paseoHome, "paseo.pid");
  const raw = await readFile(pidPath, "utf8");
  const parsed = JSON.parse(raw) as Partial<DaemonPidInfo> | null;
  const listen = typeof parsed?.listen === "string" && parsed.listen.trim() ? parsed.listen : undefined;
  const ownerEndpoint =
    typeof parsed?.ownerEndpoint === "string" && parsed.ownerEndpoint.trim() ? parsed.ownerEndpoint : undefined;
  if (!listen && !ownerEndpoint) {
    throw new Error("未检测到运行中的 Paseo daemon 监听地址（paseo.pid 缺失或无效）");
  }
  return {
    ...(listen ? { listen } : {}),
    ...(ownerEndpoint ? { ownerEndpoint } : {}),
    ...(typeof parsed?.serverId === "string" ? { serverId: parsed.serverId } : {}),
  };
}

/** The subset of the WebSocket API shared by `globalThis.WebSocket` and `ws`. */
interface DaemonSocket {
  readonly readyState: number;
  addEventListener(type: string, listener: (event: any) => void): void;
  removeEventListener(type: string, listener: (event: any) => void): void;
  send(data: string): void;
  close(): void;
}

const SOCKET_CONNECTING = 0;
const SOCKET_OPEN = 1;

/**
 * Dials the executor host's daemon.
 *
 * Plain TCP uses the runtime's built-in WebSocket; IPC needs the `ws` package.
 * Every IPC dial (Unix socket, Windows named pipe, legacy listen or #13415
 * ownerEndpoint) uses the upstream 21b2705 shape: a fixed `ws://localhost/ws`
 * URL with `createConnection: () => net.connect(socketPath)`, which is stable
 * on Windows named pipes where the `ws+unix:` URL form is not. Only a local
 * endpoint ever reaches this point: the caller refuses non-local addresses
 * before reading any credential.
 */
function openDaemonSocket(endpoint: DaemonEndpoint): DaemonSocket {
  if (endpoint.socketPath) {
    const socketPath = endpoint.socketPath;
    return new NodeWebSocket("ws://localhost/ws", undefined, {
      createConnection: () => netConnect(socketPath),
      maxPayload: 100 * 1024 * 1024,
    }) as unknown as DaemonSocket;
  }
  if (typeof globalThis.WebSocket !== "function") {
    throw new Error("当前插件运行时不支持 WebSocket");
  }
  return new globalThis.WebSocket(endpoint.url) as unknown as DaemonSocket;
}

function parseEnvelope(raw: unknown): EnvelopeMessage | null {
  if (typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as EnvelopeMessage) : null;
  } catch {
    return null;
  }
}

function extractPayloadString(payload: Record<string, unknown> | undefined, key: string): string | null {
  const value = payload?.[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function extractRemovedWorkspaceIds(payload: Record<string, unknown> | undefined): string[] {
  const raw = payload?.removedWorkspaceIds;
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === "string");
}

/**
 * Reads envelopes off the daemon socket. Every failure carries a removal
 * code: a lost connection is `RWS_LOCAL_DAEMON_UNAVAILABLE`, and a timeout
 * takes the code of the phase it ends, because a timeout before the request
 * is sent is recoverable while one after it leaves the outcome unknown.
 */
function createMessageReader(ws: DaemonSocket, timeoutMs: number) {
  const queue: EnvelopeMessage[] = [];
  const waiters: Array<{
    predicate: (msg: EnvelopeMessage) => boolean;
    resolve: (msg: EnvelopeMessage) => void;
    reject: (err: Error) => void;
  }> = [];
  let terminalError: Error | null = null;
  let closed = false;

  const failAll = (err: Error) => {
    if (terminalError) return;
    terminalError = err;
    while (waiters.length > 0) {
      const waiter = waiters.shift()!;
      waiter.reject(err);
    }
  };

  ws.addEventListener("message", (event) => {
    const msg = parseEnvelope(event.data);
    if (!msg) return;
    for (let index = 0; index < waiters.length; index += 1) {
      const waiter = waiters[index]!;
      if (waiter.predicate(msg)) {
        waiters.splice(index, 1);
        waiter.resolve(msg);
        return;
      }
    }
    queue.push(msg);
  });

  ws.addEventListener("error", () => {
    failAll(
      new RemovalError("RWS_LOCAL_DAEMON_UNAVAILABLE", "与 Paseo daemon 的连接发生错误"),
    );
  });

  ws.addEventListener("close", (event) => {
    closed = true;
    const closeReason = event.reason ? `（${event.reason}）` : "";
    failAll(
      new RemovalError(
        "RWS_LOCAL_DAEMON_UNAVAILABLE",
        `Paseo daemon 连接已关闭${closeReason}`,
      ),
    );
  });

  const waitForOpen = (waitTimeoutMs: number = timeoutMs) =>
    new Promise<void>((resolveOpen, rejectOpen) => {
      if (ws.readyState === SOCKET_OPEN) {
        resolveOpen();
        return;
      }
      if (terminalError || closed) {
        rejectOpen(terminalError ?? new RemovalError("RWS_LOCAL_DAEMON_UNAVAILABLE", "Paseo daemon 连接已关闭"));
        return;
      }
      const timer = setTimeout(() => {
        cleanup();
        rejectOpen(
          new RemovalError("RWS_LOCAL_DAEMON_UNAVAILABLE", "连接本机 Paseo daemon 超时"),
        );
      }, waitTimeoutMs);
      const onOpen = () => {
        cleanup();
        resolveOpen();
      };
      const onError = () => {
        cleanup();
        rejectOpen(
          new RemovalError("RWS_LOCAL_DAEMON_UNAVAILABLE", "无法连接到本机 Paseo daemon"),
        );
      };
      const onClose = () => {
        cleanup();
        rejectOpen(
          new RemovalError(
            "RWS_LOCAL_DAEMON_UNAVAILABLE",
            "连接到本机 Paseo daemon 时连接被关闭",
          ),
        );
      };
      const cleanup = () => {
        clearTimeout(timer);
        ws.removeEventListener("open", onOpen);
        ws.removeEventListener("error", onError);
        ws.removeEventListener("close", onClose);
      };
      ws.addEventListener("open", onOpen);
      ws.addEventListener("error", onError);
      ws.addEventListener("close", onClose);
    });

  const nextMatching = (
    predicate: (msg: EnvelopeMessage) => boolean,
    timeoutLabel: string,
    timeoutCode: RemovalErrorCode,
    waitTimeoutMs: number = timeoutMs,
  ) =>
    new Promise<EnvelopeMessage>((resolveMsg, rejectMsg) => {
      for (let index = 0; index < queue.length; index += 1) {
        const queued = queue[index]!;
        if (predicate(queued)) {
          queue.splice(index, 1);
          resolveMsg(queued);
          return;
        }
      }
      if (terminalError || closed) {
        rejectMsg(
          terminalError ??
            new RemovalError("RWS_LOCAL_DAEMON_UNAVAILABLE", "Paseo daemon 连接已关闭"),
        );
        return;
      }
      const timer = setTimeout(() => {
        const idx = waiters.indexOf(entry);
        if (idx !== -1) waiters.splice(idx, 1);
        rejectMsg(new RemovalError(timeoutCode, timeoutLabel));
      }, waitTimeoutMs);
      const entry = {
        predicate,
        resolve: (msg: EnvelopeMessage) => {
          clearTimeout(timer);
          resolveMsg(msg);
        },
        reject: (err: Error) => {
          clearTimeout(timer);
          rejectMsg(err);
        },
      };
      waiters.push(entry);
    });

  return { waitForOpen, nextMatching };
}

function sendJson(ws: DaemonSocket, payload: unknown): void {
  ws.send(JSON.stringify(payload));
}

function isHelloRejection(msg: EnvelopeMessage): boolean {
  return msg.type === "hello.rejected";
}

function isServerInfoSession(msg: EnvelopeMessage): boolean {
  return (
    msg.type === "session" &&
    msg.message?.type === "status" &&
    msg.message?.payload?.status === "server_info"
  );
}

/**
 * Runs `step`, reporting any failure as the executor host's own daemon being
 * unavailable. An error that already carries a code keeps that code.
 */
async function localDaemon<T>(step: () => Promise<T> | T): Promise<T> {
  try {
    return await step();
  } catch (error) {
    throw toRemovalError("RWS_LOCAL_DAEMON_UNAVAILABLE", error);
  }
}

/**
 * Removes a project (and archives its Paseo workspaces without modifying files on disk)
 * either directly on the local daemon or by routing through Paseo's `hosts.route` protocol.
 *
 * Every failure is thrown as a `RemovalError` whose message starts with a
 * stable `[RWS_*]` code, which the client uses to decide whether another
 * executor may be tried. Once the removal request has been sent, a lost
 * connection or route means the outcome is unknown: it is reported as
 * `RWS_RESPONSE_TIMEOUT` so the request is never silently repeated.
 *
 * A2-RWS-3 / RWS-1 timeouts: handshake/routing default to `DEFAULT_TIMEOUT_MS`
 * (5 s); only the `project.remove.response` wait defaults to
 * `DEFAULT_REMOVE_TIMEOUT_MS` (22 s). Both stay strictly under the host's 30s
 * invoke RPC cap so the structured timeout wins. An explicit `options.timeoutMs`
 * overrides BOTH phases.
 *
 * RWS-F1 (dispatch 102-B): the whole call additionally shares ONE absolute
 * deadline (`DEFAULT_OVERALL_BUDGET_MS`, 27 s < 30 s host cap). Every async wait
 * phase is clamped to `min(phaseBudget, remaining)` and an exhausted budget throws
 * the structured code of the phase it reached BEFORE the host's bare 30s timeout,
 * no matter how connect/handshake/route phases stack. An explicit
 * `options.timeoutMs` keeps its custom behavior and doubles as the overall budget.
 */
export async function removeProjectOnHost({
  serverId,
  projectId,
  paseoHome,
  timeoutMs,
}: RemoveProjectOptions): Promise<{ removedWorkspaceIds: string[] }> {
  const handshakeTimeoutMs = timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const removeTimeoutMs = timeoutMs ?? DEFAULT_REMOVE_TIMEOUT_MS;
  // RWS-F1: one absolute deadline for the entire call; every phase below shares it.
  const overallDeadline = Date.now() + (timeoutMs ?? DEFAULT_OVERALL_BUDGET_MS);
  const remainingMs = () => overallDeadline - Date.now();
  /** Clamp a phase budget to the remaining overall time; an exhausted budget fails fast. */
  const phaseBudget = (phaseMs: number, code: RemovalErrorCode, label: string): number => {
    const remaining = remainingMs();
    if (remaining <= 0) throw new RemovalError(code, label);
    return Math.min(phaseMs, remaining);
  };
  /** Before a send: an exhausted budget is a pre-send failure of the owning channel. */
  const ensureBudgetBeforeSend = (code: RemovalErrorCode, label: string): void => {
    if (remainingMs() <= 0) throw new RemovalError(code, label);
  };
  const targetServerId = serverId.trim();
  const targetProjectId = projectId.trim();
  if (!targetServerId || !targetProjectId) {
    throw new RemovalError("RWS_INVALID_INPUT", "缺少目标主机 ID 或项目 ID");
  }

  const home = paseoHome ? resolvePaseoHome({ PASEO_HOME: paseoHome }) : resolvePaseoHome();
  let ws: DaemonSocket | null = null;
  let openedRouteId: string | null = null;
  let requestSent = false;

  try {
    const pidInfo = await localDaemon(() => readDaemonPid(home));
    // #13415 dual-track resolution: a valid local `ownerEndpoint` (private IPC,
    // owner pre-admission) wins; the legacy `listen` stays available as a
    // one-shot fallback for a stale ownerEndpoint and as the only track for
    // pre-#13415 daemons. Non-local values are never dialed on either track.
    const ownerEndpoint = pidInfo.ownerEndpoint ? resolveOwnerEndpoint(pidInfo.ownerEndpoint) : null;
    let fallbackEndpoint: DaemonEndpoint | null = null;
    if (pidInfo.listen) {
      try {
        fallbackEndpoint = resolveListenEndpoint(pidInfo.listen);
      } catch {
        fallbackEndpoint = null;
      }
    }
    let endpoint: DaemonEndpoint;
    if (ownerEndpoint) {
      endpoint = ownerEndpoint;
    } else {
      endpoint = await localDaemon(() => resolveListenEndpoint(pidInfo.listen ?? ""));
      // Paseo rejects a local credential on a non-loopback TCP connection, so
      // stop here instead of opening a socket whose hello can only be refused.
      if (!endpoint.local) {
        throw new RemovalError(
          "RWS_LOCAL_DAEMON_UNAVAILABLE",
          describeNonLoopbackEndpoint(endpoint, targetProjectId),
        );
      }
    }
    const staleFallback = ownerEndpoint && fallbackEndpoint?.local ? fallbackEndpoint : null;

    // Opens the transport and waits for the socket only. A failure here
    // (ENOENT / ECONNREFUSED / connect timeout) means the endpoint is
    // transport-unreachable; a stale ownerEndpoint may then fall back ONCE to
    // the trusted local listen. Handshake failures below never fall back:
    // there the daemon itself answered.
    const openSocket = async (target: DaemonEndpoint) => {
      // G3-RWS-04: verify remaining budget BEFORE constructing a socket so an
      // exhausted staleFallback fails fast without opening and immediately closing.
      const connectBudgetMs = phaseBudget(
        handshakeTimeoutMs,
        "RWS_LOCAL_DAEMON_UNAVAILABLE",
        "连接本机 Paseo daemon 超时",
      );
      const socket = await localDaemon(() => openDaemonSocket(target));
      const socketReader = createMessageReader(socket, handshakeTimeoutMs);
      try {
        await socketReader.waitForOpen(connectBudgetMs);
      } catch (error) {
        try {
          socket.close();
        } catch {
          // The failed socket may already be gone.
        }
        throw error;
      }
      return { socket, reader: socketReader };
    };
    let connection: Awaited<ReturnType<typeof openSocket>>;
    try {
      connection = await openSocket(endpoint);
    } catch (error) {
      if (!staleFallback) throw error;
      endpoint = staleFallback;
      connection = await openSocket(endpoint);
    }
    ws = connection.socket;
    const reader = connection.reader;

    // Paseo >=0.22.0 daemons pre-admit owner IPC and no longer write local-credential;
    // neither owner IPC nor loopback fallback reads or sends hello auth.
    // RWS-3: a synchronous send failure is a pre-connection local-daemon failure.
    ensureBudgetBeforeSend("RWS_LOCAL_DAEMON_UNAVAILABLE", "整次移除预算已用尽，握手请求未发出");
    // RWS-R46-02 (dispatch 137-D): `capabilities` is deliberately EMPTY, and that
    // emptiness is a load-bearing part of the current user contract — removing a
    // project only deletes the Paseo project record and archives its workspaces,
    // never touches disk files, and stops the agents.
    //
    // Host 0.22.2 session.js carries:
    //   COMPAT(workspaceArchiveWarnings): added in v0.22.0, remove after
    //   2027-06-15 once client floor >= v0.22.0. Clients without
    //   workspace_archive_warnings keep the legacy flow.
    // handleProjectRemoveRequest therefore routes a client that does NOT declare
    // `workspace_archive_warnings` to removeProjectLegacy: no archive safety
    // inspection and no disposeBackingAfterRecordArchive, which is exactly the
    // "不动磁盘 + 自动停代理" behaviour this plugin promises.
    //
    // Declaring the capability today would REGRESS that contract: removal would
    // enter archiveSet, a running agent would block it (accepted:false + warning
    // summary → RWS_TARGET_REJECTED dead end, because the removal UI has no force
    // second confirmation like the archive flow does), and worktree backing
    // directories would be deleted.
    //
    // BEFORE the host removes that COMPAT branch (upstream observation point
    // 2027-06-15, tracked in REQUIREMENTS.md REQ-03 / OVERVIEW.md), this flow must
    // first declare `workspace_archive_warnings` AND grow the two-step
    // warnings + explicit force confirmation the archive flow already has
    // (REQ-05). The hello shape is locked by
    // tests/project-remover-ws.test.mjs :: RWS-R46-02 (local + routed inner hello).
    await localDaemon(() =>
      sendJson(ws!, {
        type: "hello",
        clientId: `rws_${randomUUID().replace(/-/g, "")}`,
        clientType: "cli",
        protocolVersion: 1,
        capabilities: {},
      }),
    );

    const outerHandshake = await reader.nextMatching(
      (msg) => isHelloRejection(msg) || isServerInfoSession(msg),
      "等待本机 Paseo daemon 握手超时",
      "RWS_LOCAL_DAEMON_UNAVAILABLE",
      phaseBudget(handshakeTimeoutMs, "RWS_LOCAL_DAEMON_UNAVAILABLE", "等待本机 Paseo daemon 握手超时"),
    );
    if (isHelloRejection(outerHandshake)) {
      const reason = typeof outerHandshake.reason === "string" ? outerHandshake.reason : "auth_rejected";
      throw new RemovalError("RWS_LOCAL_DAEMON_UNAVAILABLE", `本机 Paseo daemon 拒绝连接：${reason}`);
    }

    const localServerId =
      extractPayloadString(outerHandshake.message?.payload, "serverId") ?? pidInfo.serverId ?? "";
    if (!localServerId) {
      throw new RemovalError("RWS_LOCAL_DAEMON_UNAVAILABLE", "无法识别当前 Paseo daemon 的 serverId");
    }

    if (targetServerId === localServerId) {
      const requestId = randomUUID();
      // RWS-3: wrap the send so a synchronous socket failure becomes a coded
      // pre-connection failure, and only mark requestSent after the send succeeds.
      ensureBudgetBeforeSend("RWS_LOCAL_DAEMON_UNAVAILABLE", "整次移除预算已用尽，移除请求未发出");
      await localDaemon(() =>
        sendJson(ws!, {
          type: "session",
          message: {
            type: "project.remove.request",
            requestId,
            projectId: targetProjectId,
          },
        }),
      );
      requestSent = true;

      const response = await reader.nextMatching(
        (msg) =>
          msg.type === "session" &&
          msg.message?.payload?.requestId === requestId &&
          (msg.message?.type === "project.remove.response" || msg.message?.type === "error"),
        "等待本机移除项目响应超时",
        "RWS_RESPONSE_TIMEOUT",
        phaseBudget(removeTimeoutMs, "RWS_RESPONSE_TIMEOUT", "等待本机移除项目响应超时"),
      );

      const payload = response.message?.payload;
      requestSent = false;
      if (response.message?.type === "error") {
        throw new RemovalError(
          "RWS_TARGET_REJECTED",
          extractPayloadString(payload, "message") ?? "本机移除项目失败",
        );
      }
      if (payload?.accepted !== true) {
        throw new RemovalError(
          "RWS_TARGET_REJECTED",
          extractPayloadString(payload, "error") ?? "本机拒绝移除该项目",
        );
      }
      return { removedWorkspaceIds: extractRemovedWorkspaceIds(payload) };
    }

    const openReqId = randomUUID();
    const scopeId = randomUUID();
    ensureBudgetBeforeSend("RWS_LOCAL_DAEMON_UNAVAILABLE", "整次移除预算已用尽，路由请求未发出");
    await localDaemon(() =>
      sendJson(ws!, {
        type: "session",
        message: {
          type: "hosts.route.open.request",
          requestId: openReqId,
          serverId: targetServerId,
          scopeId,
        },
      }),
    );

    const openResp = await reader.nextMatching(
      (msg) =>
        msg.type === "session" &&
        msg.message?.payload?.requestId === openReqId &&
        (msg.message?.type === "hosts.route.open.response" || msg.message?.type === "error"),
      `连接目标主机 ${targetServerId} 超时`,
      "RWS_ROUTE_UNAVAILABLE",
      phaseBudget(handshakeTimeoutMs, "RWS_ROUTE_UNAVAILABLE", `连接目标主机 ${targetServerId} 超时`),
    );

    const openPayload = openResp.message?.payload;
    if (openResp.message?.type === "error") {
      throw new RemovalError(
        "RWS_ROUTE_UNAVAILABLE",
        extractPayloadString(openPayload, "message") ??
          `无法路由到目标主机 ${targetServerId}（请确认该主机已配对且在线）`,
      );
    }

    const routeId = extractPayloadString(openPayload, "routeId");
    if (!routeId) {
      throw new RemovalError(
        "RWS_ROUTE_UNAVAILABLE",
        extractPayloadString(openPayload, "error") ?? `目标主机 ${targetServerId} 路由建立失败`,
      );
    }
    openedRouteId = routeId;

    // RWS-3: route frames go out over the same local socket; a synchronous send
    // failure is a pre-connection local-daemon failure (the request never left).
    const sendInner = (payload: unknown) =>
      localDaemon(() =>
        sendJson(ws!, {
          type: "session",
          message: {
            type: "hosts.route.frame.request",
            routeId,
            data: JSON.stringify(payload),
            binary: false,
          },
        }),
      );

    const waitInner = async (
      predicate: (inner: EnvelopeMessage) => boolean,
      timeoutLabel: string,
      timeoutCode: RemovalErrorCode,
      waitTimeoutMs?: number,
    ): Promise<EnvelopeMessage> => {
      // RWS-2: one absolute deadline for the whole wait. Irrelevant route frames
      // must NOT reset the budget (the former per-frame nextMatching timer let a
      // chatty route keep the handler alive indefinitely).
      // RWS-F1: the wait is ALSO clamped to the remaining overall call budget.
      const deadline = Math.min(Date.now() + (waitTimeoutMs ?? handshakeTimeoutMs), overallDeadline);
      while (true) {
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) throw new RemovalError(timeoutCode, timeoutLabel);
        const frame = await reader.nextMatching((msg) => {
          if (msg.type !== "session") return false;
          const m = msg.message;
          if (!m) return false;
          if (
            m.type === "hosts.route.closed" &&
            (extractPayloadString(m.payload, "subscriptionId") === routeId ||
              extractPayloadString(m.payload, "routeId") === routeId)
          ) {
            return true;
          }
          return (
            m.type === "hosts.route.frame" &&
            extractPayloadString(m.payload, "subscriptionId") === routeId &&
            typeof m.payload?.data === "string"
          );
        }, timeoutLabel, timeoutCode, remainingMs);

        if (frame.message?.type === "hosts.route.closed") {
          throw new RemovalError(
            "RWS_ROUTE_UNAVAILABLE",
            extractPayloadString(frame.message.payload, "message") ??
              `到目标主机 ${targetServerId} 的路由已断开`,
          );
        }

        const inner = parseEnvelope(frame.message?.payload?.data);
        if (inner && predicate(inner)) {
          return inner;
        }
      }
    };

    ensureBudgetBeforeSend("RWS_ROUTE_UNAVAILABLE", `整次移除预算已用尽，到目标主机 ${targetServerId} 的隧道握手未发出`);
    // RWS-R46-02: the tunneled hello keeps the SAME deliberately empty capability
    // set as the local one — the target host must also stay on its COMPAT
    // (workspaceArchiveWarnings) legacy removal flow. See the local hello above
    // for the 2027-06-15 observation point and the required two-step route.
    await sendInner({
      type: "hello",
      clientId: `rws_r_${randomUUID().replace(/-/g, "")}`,
      clientType: "cli",
      protocolVersion: 1,
      capabilities: {},
    });

    const innerHandshake = await waitInner(
      (inner) => isHelloRejection(inner) || isServerInfoSession(inner),
      `等待目标主机 ${targetServerId} 握手超时`,
      "RWS_ROUTE_UNAVAILABLE",
    );
    if (isHelloRejection(innerHandshake)) {
      const reason = typeof innerHandshake.reason === "string" ? innerHandshake.reason : "rejected";
      throw new RemovalError("RWS_ROUTE_UNAVAILABLE", `目标主机 ${targetServerId} 拒绝连接：${reason}`);
    }

    const removeReqId = randomUUID();
    // RWS-3: only mark requestSent after the send succeeds; a synchronous send
    // failure means the request never left and may fail over to another executor.
    ensureBudgetBeforeSend("RWS_ROUTE_UNAVAILABLE", `整次移除预算已用尽，到目标主机 ${targetServerId} 的移除请求未发出`);
    await sendInner({
      type: "session",
      message: {
        type: "project.remove.request",
        requestId: removeReqId,
        projectId: targetProjectId,
      },
    });
    requestSent = true;

    const removeResp = await waitInner(
      (inner) =>
        inner.type === "session" &&
        inner.message?.payload?.requestId === removeReqId &&
        (inner.message?.type === "project.remove.response" || inner.message?.type === "error"),
      `等待目标主机 ${targetServerId} 移除项目响应超时`,
      "RWS_RESPONSE_TIMEOUT",
      removeTimeoutMs,
    );

    const removePayload = removeResp.message?.payload;
    requestSent = false;
    if (removeResp.message?.type === "error") {
      throw new RemovalError(
        "RWS_TARGET_REJECTED",
        extractPayloadString(removePayload, "message") ?? `目标主机 ${targetServerId} 移除项目失败`,
      );
    }
    if (removePayload?.accepted !== true) {
      throw new RemovalError(
        "RWS_TARGET_REJECTED",
        extractPayloadString(removePayload, "error") ?? `目标主机 ${targetServerId} 拒绝移除该项目`,
      );
    }
    return { removedWorkspaceIds: extractRemovedWorkspaceIds(removePayload) };
  } catch (error) {
    const code = removalErrorCodeOf(error);
    // The request left this host and the channel broke before an answer
    // arrived: the target may or may not have removed the project.
    const outcomeUnknown =
      requestSent && (code === "RWS_LOCAL_DAEMON_UNAVAILABLE" || code === "RWS_ROUTE_UNAVAILABLE");
    const formatted = formatRemovalError(error, targetServerId);
    if (!code) throw new Error(formatted);
    if (!outcomeUnknown) throw new RemovalError(code, stripRemovalCode(formatted));
    throw new RemovalError(
      "RWS_RESPONSE_TIMEOUT",
      `移除请求已发出但连接中断，结果未知：${stripRemovalCode(formatted)}`,
    );
  } finally {
    if (ws && ws.readyState === SOCKET_OPEN && openedRouteId) {
      try {
        sendJson(ws!, {
          type: "session",
          message: { type: "hosts.route.close.request", routeId: openedRouteId },
        });
      } catch {
        // Best-effort cleanup before socket close.
      }
    }
    if (ws && (ws.readyState === SOCKET_OPEN || ws.readyState === SOCKET_CONNECTING)) {
      try {
        ws.close();
      } catch {
        // Ignore close errors during teardown.
      }
    }
  }
}
