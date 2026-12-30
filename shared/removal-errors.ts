/**
 * Stable, machine-readable error codes for project removal.
 *
 * The server (`server/public-paseo-rpc.ts`) throws every failure it detects as
 * a `RemovalError`, whose message starts with `[RWS_<CODE>]`. The RPC layer
 * only transports an error's text, so the client (`client/project-removal.ts`)
 * classifies a failure by that code instead of by matching the Chinese prose.
 * Wording may therefore change freely without altering failover decisions.
 *
 * Pure TypeScript: no DOM, React Native, or Paseo imports, so the same module
 * runs inside the React Native client bundle, the server, and `node --test`.
 */

export const REMOVAL_ERROR_CODES = [
  /** The RPC input is blank; nothing was sent. */
  "RWS_INVALID_INPUT",
  /** The executor host's own daemon could not be reached or handshaken. */
  "RWS_LOCAL_DAEMON_UNAVAILABLE",
  /** A forwarding relay could not open or keep a route to the target host. */
  "RWS_ROUTE_UNAVAILABLE",
  /** The request was sent but no answer arrived; the outcome is unknown. */
  "RWS_RESPONSE_TIMEOUT",
  /** The target host answered and refused; another path cannot help. */
  "RWS_TARGET_REJECTED",
] as const;

export type RemovalErrorCode = (typeof REMOVAL_ERROR_CODES)[number];

/**
 * R222-R1 M01: stable structured code carried by a successful RPC transport
 * response when Paseo's public projects.remove reports recoverable archive
 * warnings. This is not a thrown RWS_* failure: the client may show every
 * warning and send a second explicit `force: true` request.
 */
export const PROJECT_REMOVAL_BLOCKED_CODE = "RWS_PROJECT_REMOVE_BLOCKED" as const;

const CODE_PATTERN = /\[(RWS_[A-Z_]+)\]/;
/** Inspect the error itself plus up to this many `cause` hops. */
const MAX_CAUSE_DEPTH = 4;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Reads the first `[RWS_*]` token embedded in an error message, if any. */
export function removalCodeFromMessage(message: string): RemovalErrorCode | null {
  const match = CODE_PATTERN.exec(message);
  if (!match) return null;
  return match[1] as RemovalErrorCode;
}

/** Human-readable text without the leading code token. */
export function stripRemovalCode(message: string): string {
  return message.replace(/^\s*\[RWS_[A-Z_]+\]\s*/, "");
}

/**
 * Display text for a removal failure, cleaned of transport-layer wrapping.
 *
 * The real chain (Paseo 0.20.3): the daemon answers a failed handler with
 * `Request failed: <message>` (app.asar, the session `rpc_error` emitter),
 * and the app's `DaemonRpcError` appends ` requestType=<type> code=<code>`
 * to the message while exposing the daemon text as `userMessage` (renderer
 * bundle). Prefer `userMessage`, then strip the leading `Request failed: `,
 * the trailing `requestType=… code=…`, and any embedded `[RWS_*]` code, so
 * the user sees only the plugin's own prose.
 */
export function cleanRemovalErrorText(error: unknown): string {
  const record = isRecord(error) ? error : null;
  const userMessage =
    record && typeof record.userMessage === "string" && record.userMessage ? record.userMessage : null;
  const message = error instanceof Error && error.message ? error.message : null;
  const raw = userMessage ?? message ?? String(error);
  return raw
    .replace(/\s+requestType=\S+(?:\s+code=\S+)?$/, "")
    .replace(/\s+code=\S+$/, "")
    .replace(/^Request failed:\s*/, "")
    .replace(/\[RWS_[A-Z_]+\]\s*/g, "")
    .trim();
}

/**
 * The removal code carried by `error`, looking at its own `message`, an
 * explicit `code` property, and a bounded chain of `error.cause`. The visited
 * set guards against cyclic `cause` chains.
 */
export function removalErrorCodeOf(error: unknown): RemovalErrorCode | null {
  if (typeof error === "string") return removalCodeFromMessage(error);
  const visited = new Set<unknown>();
  let current: unknown = error;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth += 1) {
    if (!isRecord(current) || visited.has(current)) return null;
    visited.add(current);
    if (typeof current.code === "string" && (REMOVAL_ERROR_CODES as readonly string[]).includes(current.code)) {
      return current.code as RemovalErrorCode;
    }
    if (typeof current.message === "string") {
      const code = removalCodeFromMessage(current.message);
      if (code) return code;
    }
    current = current.cause;
  }
  return null;
}

/** Error thrown by the server; `message` always starts with `[<code>]`. */
export class RemovalError extends Error {
  readonly code: RemovalErrorCode;

  constructor(code: RemovalErrorCode, message: string) {
    super(`[${code}] ${message}`);
    this.name = "RemovalError";
    this.code = code;
  }
}

/**
 * Wraps an arbitrary failure as a `RemovalError`. An error that already
 * carries a code keeps it, so redaction or re-wrapping never loses it.
 */
export function toRemovalError(code: RemovalErrorCode, error: unknown): RemovalError {
  const existing = removalErrorCodeOf(error);
  const message = error instanceof Error ? error.message : String(error);
  if (existing) return new RemovalError(existing, stripRemovalCode(message));
  return new RemovalError(code, message);
}
