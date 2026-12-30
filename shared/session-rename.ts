/**
 * R67 public contract helpers shared by the sidebar, plugin RPC and server.
 * Legacy error codes stay in `RenameSessionErrorCode` for mixed-version hosts
 * that may still answer with them; the public-API handler and local validator
 * never emit the retired CLI/cmd-only codes.
 */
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
  /** R222-S01: defensive mapping for archive-prose errors only; real Paseo 0.23.0 updates archived agents too. */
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
  | { readonly ok: false; readonly code: "invalid_title" | "title_too_long"; readonly message: string };

/**
 * Trim, require 1..200 UTF-16 code units (same bound as host zod title schema).
 * R222 Wave 2B: the title now travels as a structured `{ title }` value through
 * the public `agents.ref(agentId).update` API, never through cmd.exe or any
 * shell. ASCII double quotes, line breaks and other characters are therefore
 * valid title content; only non-strings, blank-after-trim and overlong titles
 * are rejected here.
 */
export function normalizeSessionRenameTitle(raw: unknown): SessionTitleValidation {
  if (typeof raw !== "string") return { ok: false, code: "invalid_title", message: "请输入会话标题。" };
  const title = raw.trim();
  if (title.length === 0) return { ok: false, code: "invalid_title", message: "会话标题不能为空。" };
  if (title.length > MAX_SESSION_TITLE_CHARS) {
    return { ok: false, code: "title_too_long", message: `会话标题不能超过 ${MAX_SESSION_TITLE_CHARS} 个字符。` };
  }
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
