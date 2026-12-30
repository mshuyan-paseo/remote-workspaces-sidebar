/**
 * R222 Wave 2B — project removal and session rename RPCs executed exclusively
 * through the public, caller-scoped `context.paseo` API (SDK 0.23.1 aligned).
 *
 * There is no daemon discovery, socket handshake, CLI spawn, or stored API
 * reference here: every handler receives the current call's API and awaits
 * all work before returning. The structural types below are the public
 * contract subset this server consumes; no runtime @getpaseo/client
 * import is needed.
 */
import {
  isValidSessionAgentId,
  normalizeSessionRenameTitle,
  type RenameSessionRpcOutput,
} from "../shared/session-rename.ts";
import { PROJECT_REMOVAL_BLOCKED_CODE, RemovalError } from "../shared/removal-errors.ts";
import { redactPrivateText } from "../shared/private-text-redaction.ts";
import type {
  RemoveProjectBlockedOutput,
  RemoveProjectBlockedWarning,
  RemoveProjectRpcOutput,
} from "../shared/contracts.ts";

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
  /** R222-R1 M01: true only after the user explicitly confirms the force step. */
  readonly force?: boolean;
  /** This daemon's own public server id (`server.host.id`), captured once at contribute time. */
  readonly localServerId: string;
  /** Test-only scaled budget; production omits it and uses REMOVE_RPC_TIMEOUT_MS (27s). */
  readonly timeoutMs?: number;
}

export interface RenameSessionWithPaseoOptions {
  readonly agentId: string;
  readonly title: string;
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

/**
 * R238 D-R1/S-R1: the ONE server-side sanitizer for untrusted text leaving the
 * public removal and rename RPCs. Every dynamic host detail, warning field and
 * interpolated server id passes through this funnel before it can reach an RPC
 * response; raw exception prose is never concatenated or sliced directly.
 *
 * The shared `redactPrivateText` authority runs BEFORE the length cap, hiding
 * Windows/POSIX/home paths, credentials, Bearer/API tokens and e-mail addresses
 * with the RWS placeholders. Only the first meaningful line is kept so embedded
 * stack frames never leave the server; raw `[RWS_*]` tokens from host text are
 * removed so they cannot spoof the machine code of our own `RemovalError`
 * envelope. Machine codes added by our envelope/structured response remain
 * intact for clients and failover.
 */
/** Final `RemovalError.message` budget includes the `[RWS_*] ` machine-code envelope. */
const REMOVAL_ERROR_MAX_CHARS = 800;
const TARGET_REJECTED_ENVELOPE = "[RWS_TARGET_REJECTED] ";
const REMOVAL_TEXT_MAX_DETAIL_CHARS = REMOVAL_ERROR_MAX_CHARS - TARGET_REJECTED_ENVELOPE.length;
const REMOVAL_TEXT_MAX_WARNING_CHARS = 300;
const REMOVAL_TEXT_MAX_WORKSPACE_ID_CHARS = 200;
const REMOVAL_TEXT_MAX_PLUGIN_NAME_CHARS = 80;
const REMOVAL_TEXT_MAX_ROUTE_TARGET_CHARS = 200;
const RENAME_MESSAGE_MAX_CHARS = 300;

const REMOVAL_TEXT_REDACTION = {
  mode: "all",
  placeholder: "[路径已隐藏]",
  homePlaceholder: "[路径已隐藏]",
  credentialPlaceholder: "[redacted]",
  redactEmails: true,
  emailPlaceholder: "[邮箱已隐藏]",
} as const;

/**
 * Returns sanitized single-line text, or null when the input has no meaningful
 * non-stack text (or is not a string/Error-like/message-carrying record).
 */
function sanitizeUntrustedRemovalText(raw: unknown, maxLength: number): string | null {
  let source: string | null = null;
  try {
    if (typeof raw === "string") source = raw;
    else if (isRecord(raw) && typeof raw.message === "string") source = raw.message;
  } catch {
    return null;
  }
  if (source === null) return null;
  for (const rawLine of source.replace(/\r\n?/g, "\n").split("\n")) {
    const line = rawLine.trim();
    if (line.length === 0 || /^at\s/.test(line)) continue;
    const stripped = line.replace(/\[RWS_[A-Z_]+\]\s*/g, "").replace(/\s+/g, " ").trim();
    if (stripped.length === 0) continue;
    const cleaned = redactPrivateText(stripped, {
      ...REMOVAL_TEXT_REDACTION,
      maxLength,
      truncationMarker: "…",
    }).trim();
    if (cleaned.length > 0) return cleaned;
  }
  return null;
}

function routeUnavailableMessage(targetServerId: string): string {
  const safeTarget =
    sanitizeUntrustedRemovalText(targetServerId, REMOVAL_TEXT_MAX_ROUTE_TARGET_CHARS) ?? "未知主机";
  return `无法路由到目标主机 ${safeTarget}（请确认该主机已配对且在线）`;
}

function safeWarningCode(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return /^[A-Za-z0-9._:-]{1,80}$/.test(trimmed) ? trimmed : undefined;
}

/**
 * Flattens Paseo's blocked workspace groups into the RPC's wire warnings:
 * every item names its workspace and carries a server-redacted reason.
 */
export function buildBlockedRemovalResponse(
  blocked: readonly PublicRemoveBlockedWorkspace[],
  fallbackWorkspaceId: string,
): RemoveProjectBlockedOutput {
  const warnings: RemoveProjectBlockedWarning[] = [];
  const fallbackWorkspace =
    sanitizeUntrustedRemovalText(fallbackWorkspaceId, REMOVAL_TEXT_MAX_WORKSPACE_ID_CHARS) ?? "unknown";
  for (const entry of blocked) {
    const workspaceId =
      sanitizeUntrustedRemovalText(
        isRecord(entry) ? entry.workspaceId : undefined,
        REMOVAL_TEXT_MAX_WORKSPACE_ID_CHARS,
      ) ?? fallbackWorkspace;
    const entryWarnings = isRecord(entry) && Array.isArray(entry.warnings) ? entry.warnings : [];
    if (entryWarnings.length === 0) {
      warnings.push({ workspaceId, message: "该工作区触发了主机的移除安全检查。" });
      continue;
    }
    for (const rawWarning of entryWarnings) {
      const message =
        sanitizeUntrustedRemovalText(
          isRecord(rawWarning) ? rawWarning.message : rawWarning,
          REMOVAL_TEXT_MAX_WARNING_CHARS,
        ) ?? "主机返回了未具体说明的阻止原因。";
      const code = safeWarningCode(isRecord(rawWarning) ? rawWarning.code : undefined);
      const pluginName =
        isRecord(rawWarning) && isRecord(rawWarning.plugin) && typeof rawWarning.plugin.name === "string"
          ? sanitizeUntrustedRemovalText(rawWarning.plugin.name, REMOVAL_TEXT_MAX_PLUGIN_NAME_CHARS)
          : null;
      warnings.push({
        workspaceId,
        message,
        ...(code !== undefined ? { code } : {}),
        ...(pluginName !== null ? { pluginName } : {}),
      });
    }
  }
  if (warnings.length === 0) {
    warnings.push({ workspaceId: fallbackWorkspace, message: "目标主机阻止了项目移除，但未返回具体警告。" });
  }
  return {
    ok: false,
    status: "blocked",
    code: PROJECT_REMOVAL_BLOCKED_CODE,
    message: "目标主机阻止了项目移除，请查看警告后决定是否强制移除。",
    warnings,
  };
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
  return new RemovalError(
    "RWS_TARGET_REJECTED",
    sanitizeUntrustedRemovalText(error, REMOVAL_TEXT_MAX_DETAIL_CHARS) ?? "目标主机拒绝移除该项目",
  );
}

const REMOVE_LATE_OPERATION = Symbol("rws-remove-late-operation");
const REMOVE_DEADLINE_EXHAUSTED = Symbol("rws-remove-deadline-exhausted");

/**
 * Removes a project through the caller-scoped public Paseo API.
 *
 * R222-R1 M01/c-152: `force` defaults to false and is forwarded verbatim;
 * `force: true` is sent only when the caller explicitly confirmed the warning
 * flow. A `blocked` answer with force:false returns a structured, sanitized,
 * recoverable response instead of throwing an error dead end.
 *
 * R222-R1 M02: ONE absolute deadline covers both `hosts.client(serverId)`
 * route acquisition/connect and `targetApi.projects.remove(...)`. The single
 * timer is always cleared in finally; late underlying promises only have a
 * no-op catch attached; a late `hosts.client` resolution may only best-effort
 * release the child it just acquired and never dispatches a new operation.
 *
 * R222-R2: the caller-scoped API is passed as a direct positional argument
 * (never wrapped in an object property by callers or retained after return).
 * After every pre-send await the wall clock is checked against `deadlineAt`
 * again; an exhausted budget never gets clamped to a fresh 1ms dispatch.
 */
export async function removeProjectWithPaseo(
  paseo: PublicPaseoApi,
  { serverId, projectId, force, localServerId, timeoutMs }: RemoveProjectWithPaseoOptions,
): Promise<RemoveProjectRpcOutput> {
  const targetServerId = serverId.trim();
  const targetProjectId = projectId.trim();
  if (!targetServerId || !targetProjectId) {
    throw new RemovalError("RWS_INVALID_INPUT", "缺少目标主机 ID 或项目 ID");
  }
  const forceRequested = force === true;
  const budgetMs =
    typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : REMOVE_RPC_TIMEOUT_MS;
  const deadlineAt = Date.now() + budgetMs;
  const isRouted = targetServerId !== localServerId;

  let targetApi: PublicPaseoApi = paseo;
  let ownsTargetApi = false;
  let releasedTargetApi = false;
  let phase: "acquire" | "remove" = isRouted ? "acquire" : "remove";
  let settled = false;
  let timeoutRejected = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutError = (): RemovalError =>
    new RemovalError("RWS_RESPONSE_TIMEOUT", "移除项目响应超时，远端执行结果未知，未自动重发，请刷新核对项目状态。");
  const releaseTargetApi = (): void => {
    if (!ownsTargetApi || releasedTargetApi) return;
    releasedTargetApi = true;
    try {
      const pending = targetApi.dispose?.();
      // Cleanup is best-effort and must never extend the absolute deadline.
      if (pending) void Promise.resolve(pending).catch(() => undefined);
    } catch {
      // The caller-scoped parent also releases the routed child on handler exit.
    }
  };

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      timeoutRejected = true;
      reject(timeoutError());
    }, Math.max(0, deadlineAt - Date.now()));
  });

  const operation = (async (): Promise<
    PublicRemoveProjectResult | typeof REMOVE_LATE_OPERATION | typeof REMOVE_DEADLINE_EXHAUSTED
  > => {
    if (isRouted) {
      const acquired = await paseo.hosts.client(targetServerId);
      targetApi = acquired;
      ownsTargetApi = true;
      if (settled) {
        // The timer won while hosts.client was pending. This continuation is
        // late: release the just-acquired routed child and never dispatch a
        // removal through it.
        releaseTargetApi();
        return REMOVE_LATE_OPERATION;
      }
    }
    if (settled) return REMOVE_LATE_OPERATION;
    const remainingMs = deadlineAt - Date.now();
    if (remainingMs <= 0) {
      // The timer macrotask may still be queued behind the microtask that
      // resolved hosts.client. The wall clock is authoritative: an exhausted
      // budget is terminal, never revived to 1ms, and projects.remove gets
      // zero calls.
      releaseTargetApi();
      return REMOVE_DEADLINE_EXHAUSTED;
    }
    phase = "remove";
    return await targetApi.projects.remove(targetProjectId, {
      force: forceRequested,
      timeoutMs: remainingMs,
    });
  })();
  // Background operations may settle after the timeout won the race. Swallow a
  // late rejection without invoking any further Paseo API from that callback.
  void operation.catch(() => undefined);

  try {
    let outcome: PublicRemoveProjectResult | typeof REMOVE_LATE_OPERATION | typeof REMOVE_DEADLINE_EXHAUSTED;
    try {
      outcome = await Promise.race([operation, timeoutPromise]);
    } catch (error) {
      if (timeoutRejected) throw timeoutError();
      if (phase === "acquire") {
        throw new RemovalError("RWS_ROUTE_UNAVAILABLE", routeUnavailableMessage(targetServerId));
      }
      throw classifyRemoveFailure(error, ownsTargetApi ? "remote" : "local", targetServerId);
    }
    if (outcome === REMOVE_LATE_OPERATION || outcome === REMOVE_DEADLINE_EXHAUSTED || timeoutRejected) {
      throw timeoutError();
    }
    if (!isRecord(outcome) || typeof outcome.status !== "string") {
      throw new RemovalError("RWS_TARGET_REJECTED", "目标主机返回了无法识别的项目移除结果");
    }
    if (outcome.status === "removed") {
      const ids = outcome.removedWorkspaceIds;
      if (!Array.isArray(ids) || !ids.every((id): id is string => typeof id === "string")) {
        throw new RemovalError("RWS_TARGET_REJECTED", "目标主机返回了无法识别的项目移除结果");
      }
      return { removedWorkspaceIds: [...ids] };
    }
    if (outcome.status === "blocked") {
      if (forceRequested) {
        throw new RemovalError("RWS_TARGET_REJECTED", "强制移除仍被目标主机阻止，项目未移除。");
      }
      const blocked = Array.isArray(outcome.blocked)
        ? (outcome.blocked as readonly PublicRemoveBlockedWorkspace[])
        : [];
      return buildBlockedRemovalResponse(blocked, targetProjectId);
    }
    throw new RemovalError("RWS_TARGET_REJECTED", "目标主机返回了无法识别的项目移除结果");
  } finally {
    settled = true;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    releaseTargetApi();
  }
}

const renameFail = (
  code: RenameSessionRpcOutput["code"],
  message: string,
  outcomeUnknown = false,
): RenameSessionRpcOutput => ({
  ok: false,
  code,
  message: sanitizeUntrustedRemovalText(message, RENAME_MESSAGE_MAX_CHARS) ?? "重命名失败，会话标题未确认更新。请稍后重试。",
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
  // R222-S01: real Paseo 0.23.0 does NOT reject a title update merely because
  // the agent is archived. `updateAgentCommand` -> `updateAgentMetadata` ->
  // `setTitle` (live) or `writeStoredMetadata` (stored) persists the title
  // without checking archivedAt and emits accepted:true. This `/archiv/`
  // branch is defensive mapping only (e.g. a future/older host rejecting with
  // archive prose); do not claim the real 0.23.0 host blocks archived renames.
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
 *
 * R222-R2 wall-clock audit: rename has no `hosts.client` route acquisition,
 * no outer deadline timer, and no pre-send await; validation is synchronous
 * and `agents.ref(agentId).update(...)` is invoked immediately, so there is no
 * expired-microtask window that could dispatch a second RPC. The caller-scoped
 * API arrives as a direct positional argument and is never wrapped or stored.
 */
export async function renameSessionWithPaseo(
  paseo: PublicPaseoApi,
  { agentId, title }: RenameSessionWithPaseoOptions,
): Promise<RenameSessionRpcOutput> {
  if (!isValidSessionAgentId(agentId)) return renameFail("invalid_agent", "会话 ID 格式无效，无法重命名。");
  const normalized = normalizeSessionRenameTitle(title);
  if (!normalized.ok) return renameFail(normalized.code, normalized.message);
  try {
    await paseo.agents.ref(agentId).update({ title: normalized.title }, { timeoutMs: SESSION_RENAME_TIMEOUT_MS });
    return {
      ok: true,
      code: "renamed",
      message: sanitizeUntrustedRemovalText("会话名称已更新。", RENAME_MESSAGE_MAX_CHARS) ?? "会话名称已更新。",
    };
  } catch (error) {
    return classifyPublicRenameFailure(error);
  }
}
