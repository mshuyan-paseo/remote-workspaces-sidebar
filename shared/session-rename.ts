/** R67 public contract helpers shared by the sidebar, plugin RPC and server CLI runner. */
export const MAX_SESSION_TITLE_CHARS = 200;
export const SESSION_TITLE_FIELD_MAX = MAX_SESSION_TITLE_CHARS;
export const SESSION_AGENT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RenameSessionErrorCode =
  | "invalid_agent"
  | "invalid_title"
  | "title_too_long"
  | "invalid_characters"
  | "windows_cmd_quote"
  | "cli_missing"
  | "not_found"
  | "archived"
  | "offline"
  | "unsupported"
  | "timeout"
  | "unknown_outcome"
  | "failed";

export interface RenameSessionRpcInput {
  readonly agentId: string;
  readonly title: string;
}

export interface RenameSessionRpcOutput {
  readonly ok: boolean;
  readonly code: "renamed" | RenameSessionErrorCode;
  /** Chinese user-facing text, already sanitized on the server. */
  readonly message: string;
  /** True when the CLI may have reached the daemon but no definite result was observed. */
  readonly outcomeUnknown?: boolean;
}

export type SessionTitleValidation =
  | { readonly ok: true; readonly title: string }
  | { readonly ok: false; readonly code: "invalid_title" | "title_too_long" | "invalid_characters"; readonly message: string };

/**
 * Trim, require 1..200 UTF-16 code units (same bound as host zod title schema).
 * Quotes are accepted here: only the actual target invocation can decide whether
 * the Windows .cmd channel is in use. The server rejects `"` for that channel
 * before spawning, while POSIX/direct executables pass it through verbatim.
 */
export function normalizeSessionRenameTitle(raw: unknown): SessionTitleValidation {
  if (typeof raw !== "string") return { ok: false, code: "invalid_title", message: "请输入会话标题。" };
  const title = raw.trim();
  if (title.length === 0) return { ok: false, code: "invalid_title", message: "会话标题不能为空。" };
  if (title.length > MAX_SESSION_TITLE_CHARS) {
    return { ok: false, code: "title_too_long", message: `会话标题不能超过 ${MAX_SESSION_TITLE_CHARS} 个字符。` };
  }
  // The public Windows .cmd runner rejects line breaks; reject control characters
  // here for both platforms so no newline/control byte can ever become syntax.
  if (/[\u0000-\u001f\u007f]/.test(title)) return { ok: false, code: "invalid_characters", message: "会话标题不能包含换行或其他控制字符。" };
  return { ok: true, title };
}

export function isValidSessionAgentId(raw: unknown): raw is string {
  return typeof raw === "string" && SESSION_AGENT_ID_PATTERN.test(raw);
}

/** True when the editable draft is valid AND differs from the original effective title after trimming. */
export function sessionRenameDraftState(raw: string, originalTitle: string): {
  readonly title: string;
  readonly valid: boolean;
  readonly changed: boolean;
  readonly error: string | null;
} {
  const normalized = normalizeSessionRenameTitle(raw);
  if (!normalized.ok) return { title: raw.trim(), valid: false, changed: false, error: normalized.message };
  return { title: normalized.title, valid: true, changed: normalized.title !== originalTitle.trim(), error: null };
}
