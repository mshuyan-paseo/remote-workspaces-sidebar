/**
 * R222 Wave 2B — project removal and session rename RPCs executed exclusively
 * through Paseo 0.23.0's public, caller-scoped `context.paseo` API.
 *
 * There is no daemon discovery, socket handshake, CLI spawn, or stored API
 * reference here: every handler receives the current call's API and awaits
 * all work before returning. The structural types below are the public
 * 0.23.0 contract subset this server consumes; no runtime @getpaseo/client
 * import is needed.
 */
import {
  isValidSessionAgentId,
  normalizeSessionRenameTitle,
  type RenameSessionRpcOutput,
} from "../shared/session-rename.ts";
import { RemovalError } from "../shared/removal-errors.ts";

export const REMOVE_RPC_TIMEOUT_MS = 27_000;
export const SESSION_RENAME_TIMEOUT_MS = 12_000;

export interface PublicRemoveWarning {
  readonly message: string;
  readonly code?: string;
  readonly plugin?: { readonly id: string; readonly name: string };
}

export interface PublicRemoveBlockedWorkspace {
  readonly workspaceId: string;
  readonly warnings: readonly PublicRemoveWarning[];
}

export type PublicRemoveProjectResult =
  | { readonly status: "removed"; readonly removedWorkspaceIds: readonly string[] }
  | {
      readonly status: "blocked";
      readonly blocked: readonly PublicRemoveBlockedWorkspace[];
      readonly removedWorkspaceIds: readonly string[];
    };

export interface PublicRemoveProjectOptions {
  readonly requestId?: string;
  readonly timeoutMs?: number;
  readonly force?: boolean;
}

export interface PublicAgentUpdatePatch {
  readonly title?: string;
  readonly labels?: Record<string, string>;
}

export interface PublicPaseoApi {
  readonly projects: {
    remove(projectId: string, options?: PublicRemoveProjectOptions): Promise<PublicRemoveProjectResult>;
  };
  readonly agents: {
    ref(agentId: string): {
      update(
        patch: PublicAgentUpdatePatch,
        options?: { readonly requestId?: string; readonly timeoutMs?: number },
      ): Promise<void>;
    };
  };
  readonly hosts: {
    client(serverId: string): Promise<PublicPaseoApi>;
  };
  dispose?(): Promise<void>;
}

export interface RemoveProjectWithPaseoOptions {
  readonly serverId: string;
  readonly projectId: string;
  /** This daemon's own public server id (`server.host.id`), captured once at contribute time. */
  readonly localServerId: string;
  /** The current RPC call's caller-scoped API. Never retained after the handler returns. */
  readonly paseo: PublicPaseoApi;
}

export interface RenameSessionWithPaseoOptions {
  readonly agentId: string;
  readonly title: string;
  /** The current RPC call's caller-scoped API. Never retained after the handler returns. */
  readonly paseo: PublicPaseoApi;
}

interface ErrorInfo {
  readonly code?: string;
  readonly text: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Collects message/name/code text along a bounded `cause` chain (cycle-safe). */
function collectErrorInfo(error: unknown): ErrorInfo {
  const parts: string[] = [];
  let code: string | undefined;
  const visited = new Set<unknown>();
  let current: unknown = error;
  for (let depth = 0; depth <= 4; depth += 1) {
    if (typeof current === "string") {
      parts.push(current);
      break;
    }
    if (!isRecord(current) || visited.has(current)) break;
    visited.add(current);
    if (code === undefined && typeof current.code === "string" && current.code.trim().length > 0) {
      code = current.code.trim();
    }
    if (typeof current.message === "string" && current.message.trim().length > 0) {
      parts.push(current.message.trim());
    }
    if (typeof current.name === "string" && current.name.trim().length > 0) {
      parts.push(current.name.trim());
    }
    current = current.cause;
  }
  return { ...(code !== undefined ? { code } : {}), text: parts.join("\n").toLowerCase() };
}

function isTimeoutError(info: ErrorInfo): boolean {
  if (info.code === "DAEMON_REQUEST_TIMEOUT" || info.code === "ETIMEDOUT" || info.code === "TIMEOUT") return true;
  return /\bno response to .+ after \d+ms\b|\btimed out\b|\btimeout\b/.test(info.text);
}

const TRANSPORT_FAILURE_PATTERN =
  /transport not connected|\bnot connected\b|connection (?:lost|closed|changed|dropped|reset|refused)|disconnected|daemon client is disposed|paseo api is disposed|paseo connection changed|cannot be used after its handler returned|socket (?:closed|error)|host transport (?:closed|failed)|\bhost\b[^\n]*\boffline\b|caller-scoped context|client is released|plugin (?:has )?stopped/;

function isTransportFailure(info: ErrorInfo): boolean {
  return info.code === "DAEMON_CONNECTION_LOST" || TRANSPORT_FAILURE_PATTERN.test(info.text);
}

/** One-line, bounded host/API detail without ever echoing raw stacks. */
function safeDetail(error: unknown, fallback: string): string {
  let raw = "";
  if (error instanceof Error && typeof error.message === "string") raw = error.message;
  else if (typeof error === "string") raw = error;
  else if (isRecord(error) && typeof error.message === "string") raw = error.message;
  const cleaned = raw.replace(/\[RWS_[A-Z_]+\]\s*/g, "").replace(/\s+/g, " ").trim();
  return cleaned.length > 0 ? cleaned.slice(0, 800) : fallback;
}

function routeUnavailableMessage(targetServerId: string): string {
  return `无法路由到目标主机 ${targetServerId}（请确认该主机已配对且在线）`;
}

/**
 * Mirrors Paseo's own archive-warning summary: first warning (plugin name
 * prefixed when present) plus a count of the remaining warnings.
 */
export function summarizeBlockedRemoval(blocked: readonly PublicRemoveBlockedWorkspace[]): string {
  const warnings = blocked.flatMap((entry) => (Array.isArray(entry.warnings) ? entry.warnings : []));
  const first = warnings[0];
  if (!first) return "目标主机阻止了项目移除。";
  const pluginName =
    first.plugin && typeof first.plugin.name === "string" && first.plugin.name.trim().length > 0
      ? `${first.plugin.name.trim()}: `
      : "";
  const message =
    typeof first.message === "string" && first.message.trim().length > 0
      ? first.message.trim()
      : "项目移除被目标主机阻止";
  const more = warnings.length - 1;
  return `目标主机阻止了项目移除：${pluginName}${message}${more > 0 ? `（另有 ${more} 条警告）` : ""}`;
}

function classifyRemoveFailure(
  error: unknown,
  scope: "local" | "remote",
  targetServerId: string,
): RemovalError {
  const info = collectErrorInfo(error);
  if (isTimeoutError(info)) {
    return new RemovalError(
      "RWS_RESPONSE_TIMEOUT",
      "移除项目响应超时，远端执行结果未知，未自动重发，请刷新核对项目状态。",
    );
  }
  const ROUTE_ERROR_CODES = new Set([
    "host_offline",
    "host_unknown",
    "host_disabled",
    "authentication_failed",
    "unsupported_capability",
  ]);
  if (scope === "remote" && info.code !== undefined && ROUTE_ERROR_CODES.has(info.code)) {
    return new RemovalError("RWS_ROUTE_UNAVAILABLE", routeUnavailableMessage(targetServerId));
  }
  if (isTransportFailure(info)) {
    // The public API does not expose whether the request left the socket.
    // Once the remove call was entered, an interrupted transport is an unknown
    // outcome; never report a pre-send code that would trigger a second removal.
    return new RemovalError(
      "RWS_RESPONSE_TIMEOUT",
      "移除请求可能已发出但连接中断，结果未知，未自动重发。请刷新核对项目状态后再决定是否重试。",
    );
  }
  return new RemovalError("RWS_TARGET_REJECTED", safeDetail(error, "目标主机拒绝移除该项目"));
}

/**
 * Removes a project through the caller-scoped public Paseo API.
 *
 * - Local project: `context.paseo.projects.remove(projectId, { timeoutMs })`.
 * - Another daemon's project (the sidebar's relay/failover candidate): a
 *   target route obtained from `context.paseo.hosts.client(serverId)` and its
 *   public `projects.remove(projectId, { timeoutMs })`. The child API is
 *   disposed before returning; the current call's `paseo` is never retained.
 * - Never passes `force`: Paseo's archive warnings are surfaced as the stable
 *   `RWS_TARGET_REJECTED` business rejection instead of silently forcing work.
 */
export async function removeProjectWithPaseo({
  serverId,
  projectId,
  localServerId,
  paseo,
}: RemoveProjectWithPaseoOptions): Promise<{ removedWorkspaceIds: string[] }> {
  const targetServerId = serverId.trim();
  const targetProjectId = projectId.trim();
  if (!targetServerId || !targetProjectId) {
    throw new RemovalError("RWS_INVALID_INPUT", "缺少目标主机 ID 或项目 ID");
  }

  let targetApi: PublicPaseoApi = paseo;
  let ownsTargetApi = false;
  if (targetServerId !== localServerId) {
    try {
      targetApi = await paseo.hosts.client(targetServerId);
      ownsTargetApi = true;
    } catch {
      throw new RemovalError("RWS_ROUTE_UNAVAILABLE", routeUnavailableMessage(targetServerId));
    }
  }

  try {
    let result: PublicRemoveProjectResult;
    try {
      result = await targetApi.projects.remove(targetProjectId, { timeoutMs: REMOVE_RPC_TIMEOUT_MS });
    } catch (error) {
      throw classifyRemoveFailure(error, ownsTargetApi ? "remote" : "local", targetServerId);
    }
    if (result.status === "removed") {
      return { removedWorkspaceIds: [...result.removedWorkspaceIds] };
    }
    if (result.status === "blocked") {
      throw new RemovalError("RWS_TARGET_REJECTED", summarizeBlockedRemoval(result.blocked));
    }
    throw new RemovalError("RWS_TARGET_REJECTED", "目标主机返回了无法识别的项目移除结果");
  } finally {
    if (ownsTargetApi) {
      try {
        await targetApi.dispose?.();
      } catch {
        // Best-effort release of the routed child API; the caller-scoped parent also cleans it up.
      }
    }
  }
}

const renameFail = (
  code: RenameSessionRpcOutput["code"],
  message: string,
  outcomeUnknown = false,
): RenameSessionRpcOutput => ({
  ok: false,
  code,
  message,
  ...(outcomeUnknown ? { outcomeUnknown: true } : {}),
});

/** Fixed, sanitized Chinese verdicts; raw host/API errors are never echoed. */
export function classifyPublicRenameFailure(error: unknown): RenameSessionRpcOutput {
  const info = collectErrorInfo(error);
  if (isTimeoutError(info)) {
    return renameFail(
      "timeout",
      "重命名请求超时，结果未知，未自动重发。请先查看会话标题是否已更新，再决定是否重试。",
      true,
    );
  }
  if (/archiv/.test(info.text)) return renameFail("archived", "该会话已归档，无法重命名。");
  if (
    /(agent|session).{0,64}(not found|does not exist|unknown|no such)|not found.{0,24}(agent|session)|no agent|unknown agent/.test(
      info.text,
    )
  ) {
    return renameFail("not_found", "该会话不存在或已被删除，无法重命名。");
  }
  if (isTransportFailure(info)) {
    return renameFail(
      "unknown_outcome",
      "重命名请求可能已发出但连接中断，结果未知，未自动重发。请先查看会话标题是否已更新，再决定是否重试。",
      true,
    );
  }
  return renameFail("failed", "重命名失败，会话标题未确认更新。请稍后重试。");
}

/**
 * Renames one session exclusively through the public
 * `agents.ref(agentId).update({ title }, { timeoutMs })` API. No CLI, shell,
 * cmd.exe quoting, or platform-specific title restriction remains.
 */
export async function renameSessionWithPaseo({
  agentId,
  title,
  paseo,
}: RenameSessionWithPaseoOptions): Promise<RenameSessionRpcOutput> {
  if (!isValidSessionAgentId(agentId)) return renameFail("invalid_agent", "会话 ID 格式无效，无法重命名。");
  const normalized = normalizeSessionRenameTitle(title);
  if (!normalized.ok) return renameFail(normalized.code, normalized.message);
  try {
    await paseo.agents.ref(agentId).update({ title: normalized.title }, { timeoutMs: SESSION_RENAME_TIMEOUT_MS });
    return { ok: true, code: "renamed", message: "会话名称已更新。" };
  } catch (error) {
    return classifyPublicRenameFailure(error);
  }
}
