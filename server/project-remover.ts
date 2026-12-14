import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { isLocalHostTarget, parseHostTarget } from "@getpaseo/protocol/host-target";
import { WebSocket as NodeWebSocket } from "ws";
import {
  RemovalError,
  type RemovalErrorCode,
  removalErrorCodeOf,
  stripRemovalCode,
  toRemovalError,
} from "../shared/removal-errors.ts";

const DEFAULT_TIMEOUT_MS = 15_000;
const LOCAL_CREDENTIAL_PATTERN = /^[A-Za-z0-9_-]{43}$/;

interface DaemonPidInfo {
  listen: string;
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

/** Expands `~` and resolves the active Paseo home directory. */
export function resolvePaseoHome(env: Record<string, string | undefined> = process.env): string {
  const configured = env.PASEO_HOME?.trim();
  if (!configured) return join(homedir(), ".paseo");
  if (configured === "~") return homedir();
  if (configured.startsWith("~/") || configured.startsWith("~\\")) {
    return resolve(join(homedir(), configured.slice(2)));
  }
  return resolve(configured);
}

/** Validates a local-credential token so malformed values fail cleanly. */
export function parseLocalCredential(raw: string): string | null {
  const trimmed = raw.trim();
  return LOCAL_CREDENTIAL_PATTERN.test(trimmed) ? trimmed : null;
}

/**
 * How this plugin reaches the executor host's own daemon.
 *
 * Paseo 0.21 (#12823) accepts `localCredential` only on a direct loopback
 * connection or a local IPC channel (Unix socket / Windows named pipe). A
 * daemon bound to a LAN or Tailscale address is reachable over TCP but its
 * local credential is rejected there, so `local` records whether Paseo would
 * accept this connection's credential at all.
 */
export interface DaemonEndpoint {
  /** WebSocket URL handed to the socket constructor. */
  readonly url: string;
  /** Unix socket path or Windows named pipe; when set the socket dials IPC. */
  readonly socketPath?: string;
  /** True only when the bytes never leave this machine (loopback or IPC). */
  readonly local: boolean;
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

  const target = parseHostTarget(trimmed);
  if (target.kind !== "socket") {
    throw new Error(`不支持的 daemon 监听目标：${target.description}`);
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
    local: isLocalHostTarget({ ...target, url }),
  };
}

/**
 * The reason a removal cannot run against a non-loopback daemon. Sending the
 * local credential there would be rejected by Paseo, so failing early with the
 * fix keeps the failure actionable instead of an opaque handshake refusal.
 */
export function describeNonLoopbackEndpoint(endpoint: DaemonEndpoint, projectId: string): string {
  let host = endpoint.url;
  try {
    host = new URL(endpoint.url).host;
  } catch {
    // Keep the raw target when the URL is unusual.
  }
  return (
    `本机 Paseo daemon 监听在非环回地址 ${host}，Paseo 0.21 起只接受环回或本地 IPC 连接上的本地凭证，` +
    `该地址无法安全认证。请把 daemon 监听改为环回（如 127.0.0.1）或本地 pipe/socket，` +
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
  const parsed = JSON.parse(raw) as Partial<DaemonPidInfo>;
  if (!parsed || typeof parsed.listen !== "string" || !parsed.listen.trim()) {
    throw new Error("未检测到运行中的 Paseo daemon 监听地址（paseo.pid 缺失或无效）");
  }
  return {
    listen: parsed.listen,
    ...(typeof parsed.serverId === "string" ? { serverId: parsed.serverId } : {}),
  };
}

async function readLocalCredential(paseoHome: string): Promise<string> {
  const credPath = join(paseoHome, "local-credential");
  const raw = await readFile(credPath, "utf8");
  const token = parseLocalCredential(raw);
  if (!token) {
    throw new Error("本机 Paseo local-credential 凭据格式无效");
  }
  return token;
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
 * Plain TCP uses the runtime's built-in WebSocket; IPC needs the `ws` package,
 * which is the same transport Paseo's own client uses for `unix://` and
 * `pipe://` listen addresses. Only a local endpoint ever reaches this point:
 * the caller refuses non-loopback addresses before reading the credential.
 */
function openDaemonSocket(endpoint: DaemonEndpoint): DaemonSocket {
  if (endpoint.socketPath) {
    return new NodeWebSocket(endpoint.url, undefined, {
      socketPath: endpoint.socketPath,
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

  const waitForOpen = () =>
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
      }, timeoutMs);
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
      }, timeoutMs);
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
 */
export async function removeProjectOnHost({
  serverId,
  projectId,
  paseoHome,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}: RemoveProjectOptions): Promise<{ removedWorkspaceIds: string[] }> {
  const targetServerId = serverId.trim();
  const targetProjectId = projectId.trim();
  if (!targetServerId || !targetProjectId) {
    throw new RemovalError("RWS_INVALID_INPUT", "缺少目标主机 ID 或项目 ID");
  }

  const home = paseoHome ? resolvePaseoHome({ PASEO_HOME: paseoHome }) : resolvePaseoHome();
  let token = "";
  let ws: DaemonSocket | null = null;
  let openedRouteId: string | null = null;
  let requestSent = false;

  try {
    const pidInfo = await localDaemon(() => readDaemonPid(home));
    const endpoint = await localDaemon(() => resolveDaemonEndpoint(pidInfo.listen));
    // Paseo rejects a local credential on a non-loopback TCP connection, so
    // stop here instead of opening a socket whose hello can only be refused.
    if (!endpoint.local) {
      throw new RemovalError(
        "RWS_LOCAL_DAEMON_UNAVAILABLE",
        describeNonLoopbackEndpoint(endpoint, targetProjectId),
      );
    }
    const credToken = await localDaemon(() => readLocalCredential(home));
    token = credToken;

    ws = await localDaemon(() => openDaemonSocket(endpoint));
    const reader = createMessageReader(ws, timeoutMs);
    await reader.waitForOpen();

    sendJson(ws, {
      type: "hello",
      clientId: `rws_${randomUUID().replace(/-/g, "")}`,
      clientType: "cli",
      protocolVersion: 1,
      auth: { kind: "localCredential", token },
      capabilities: {},
    });

    const outerHandshake = await reader.nextMatching(
      (msg) => isHelloRejection(msg) || isServerInfoSession(msg),
      "等待本机 Paseo daemon 握手超时",
      "RWS_LOCAL_DAEMON_UNAVAILABLE",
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
      requestSent = true;
      sendJson(ws, {
        type: "session",
        message: {
          type: "project.remove.request",
          requestId,
          projectId: targetProjectId,
        },
      });

      const response = await reader.nextMatching(
        (msg) =>
          msg.type === "session" &&
          msg.message?.payload?.requestId === requestId &&
          (msg.message?.type === "project.remove.response" || msg.message?.type === "error"),
        "等待本机移除项目响应超时",
        "RWS_RESPONSE_TIMEOUT",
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
    sendJson(ws, {
      type: "session",
      message: {
        type: "hosts.route.open.request",
        requestId: openReqId,
        serverId: targetServerId,
        scopeId,
      },
    });

    const openResp = await reader.nextMatching(
      (msg) =>
        msg.type === "session" &&
        msg.message?.payload?.requestId === openReqId &&
        (msg.message?.type === "hosts.route.open.response" || msg.message?.type === "error"),
      `连接目标主机 ${targetServerId} 超时`,
      "RWS_ROUTE_UNAVAILABLE",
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

    const sendInner = (payload: unknown) => {
      sendJson(ws!, {
        type: "session",
        message: {
          type: "hosts.route.frame.request",
          routeId,
          data: JSON.stringify(payload),
          binary: false,
        },
      });
    };

    const waitInner = async (
      predicate: (inner: EnvelopeMessage) => boolean,
      timeoutLabel: string,
      timeoutCode: RemovalErrorCode,
    ): Promise<EnvelopeMessage> => {
      while (true) {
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
        }, timeoutLabel, timeoutCode);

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

    sendInner({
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
    requestSent = true;
    sendInner({
      type: "session",
      message: {
        type: "project.remove.request",
        requestId: removeReqId,
        projectId: targetProjectId,
      },
    });

    const removeResp = await waitInner(
      (inner) =>
        inner.type === "session" &&
        inner.message?.payload?.requestId === removeReqId &&
        (inner.message?.type === "project.remove.response" || inner.message?.type === "error"),
      `等待目标主机 ${targetServerId} 移除项目响应超时`,
      "RWS_RESPONSE_TIMEOUT",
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
    const formatted = formatRemovalError(error, targetServerId, token ? [token] : []);
    if (!code) throw new Error(formatted);
    if (!outcomeUnknown) throw new RemovalError(code, stripRemovalCode(formatted));
    throw new RemovalError(
      "RWS_RESPONSE_TIMEOUT",
      `移除请求已发出但连接中断，结果未知：${stripRemovalCode(formatted)}`,
    );
  } finally {
    if (ws && ws.readyState === SOCKET_OPEN && openedRouteId) {
      try {
        sendJson(ws, {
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
