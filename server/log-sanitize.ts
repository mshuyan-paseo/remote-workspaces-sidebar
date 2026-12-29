/**
 * log-sanitize.ts — log redaction funnel and throttled SDK diagnostics logger.
 *
 * Relocated verbatim (R222 Wave 2B) from the retired local daemon transport module.
 * The daemon WebSocket transport is gone; these pure log-safety helpers remain the
 * production redaction funnel behind paseoGates.sanitizers.redactAndCapLog and the
 * existing D144-N / 228-M regression suite. Zero runtime dependency on @getpaseo/*.
 */
import { homedir } from "node:os";
import { isSensitiveKeyName, redactPrivateText } from "../shared/private-text-redaction.ts";

/**
 * Truncation marker appended when capping. G1-14 (capText parity, dispatch 93 R4-A-01): the marker is
 * counted WITHIN maxLen so the capped result is STRICTLY <= maxLen chars — the former slice-then-append
 * form produced maxLen+12. Mirrors archived-session-cleanup shared/sanitize.ts capText.
 */
const TRUNCATION_MARKER = "…[truncated]";

/**
 * Log sanitizer (dispatch 53 / 137-M S9 / 144-M): fold newlines, then delegate ALL redaction to the
 * shared module `redactPrivateText` — private home-class paths become `~`, credentials use the
 * historical `<REDACTED>` placeholder, emails are masked, and ordinary non-home diagnostic paths
 * stay readable (mode "home"). The shared module redacts BEFORE capping and counts the
 * `…[truncated]` marker WITHIN maxLen (default 800, strictly <= maxLen). Applied to both retry and
 * final-failure logs so a raw unlimited `error.stack` is never printed verbatim. `homeDir` is
 * injectable for deterministic tests (defaults to os.homedir()).
 */
export function redactAndCapLog(value: unknown, maxLen = 800, homeDir?: string): string {
  return redactAndCapLogWithPathMode(value, maxLen, homeDir, "home");
}

/**
 * Internal funnel behind both `redactAndCapLog` (default mode "home", public contract unchanged)
 * and the SDK diagnostics logger (dispatch 228-M: default mode "all"). `mode` only selects the
 * path policy; credentials — including whole PEM private-key blocks — emails, newline folding,
 * redact-before-cap and the `…[truncated]` marker counted inside maxLen are identical.
 */
function redactAndCapLogWithPathMode(value: unknown, maxLen: number, homeDir: string | undefined, mode: "all" | "home"): string {
  let text = value instanceof Error ? (value.stack ?? value.message) : String(value);
  text = text.replace(/\r\n/g, "\n").replace(/[\r\n]+/g, " ");
  return redactPrivateText(text, {
    mode,
    homeDirs: [homeDir ?? homedir()],
    homePlaceholder: "~",
    credentialPlaceholder: "<REDACTED>",
    redactEmails: true,
    maxLength: maxLen,
    truncationMarker: TRUNCATION_MARKER,
  });
}

// ---------------------------------------------------------------------------
// Shared sanitized + throttled SDK logger (DSH-07 / C-04 / ASC-04, dispatch 206-M)
// ---------------------------------------------------------------------------

/** Severity levels of the real `@getpaseo/client` `Logger` contract (dist/daemon-client-core.d.ts). */
export type SanitizedSdkLogLevel = "debug" | "info" | "warn" | "error";

/** Lifetime diagnostics of a sanitized SDK logger; never contains raw payloads or keys. */
export interface SanitizedSdkLoggerStats {
  /** Lines handed to the sink (including first and periodic heartbeat lines). */
  emitted: number;
  /** Calls suppressed by the per-key throttle. */
  suppressed: number;
  /** Entries currently held in the bounded LRU key table. */
  trackedKeys: number;
}

/**
 * Structural drop-in for `@getpaseo/client`'s `Logger`:
 *   interface Logger { debug/info/warn/error(obj: object, msg?: string): void }
 * (verified in session-workbench/node_modules/@getpaseo/client@0.22.4 dist/daemon-client-core.d.ts).
 * The SDK default `consoleLogger` prints `msg, obj` raw to console.warn/error; passing this logger
 * as `logger` to DaemonClient / createLeanHostClient keeps every SDK diagnostic on one sanitized,
 * length-capped, stable-key-throttled funnel. `reset()` is the recovery hook (call on reconnect /
 * healthy state) and `stats()` is read-only diagnostics.
 */
export interface SanitizedSdkLogger {
  debug(obj: object, msg?: string): void;
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
  /** Clears all per-key throttle counters so the next failure logs immediately as a first line. */
  reset(): void;
  /** Lifetime emitted/suppressed totals plus the current bounded key-table size. */
  stats(): SanitizedSdkLoggerStats;
}

export interface SanitizedSdkLoggerOptions {
  /** Sink receiving one sanitized line + its level. Defaults to level-mapped console methods. */
  sink?: (line: string, level: SanitizedSdkLogLevel) => void;
  /** Emit every Nth consecutive occurrence per stable key (first is always emitted). Default 10; 0 disables count cadence. */
  everyN?: number;
  /** Also emit when at least this many ms elapsed since the key's last emitted line. Default 60000; <=0 disables heartbeat. */
  heartbeatMs?: number;
  /** Injectable wall clock in ms for deterministic tests. Default Date.now. */
  now?: () => number;
  /** Maximum characters per emitted line (redaction runs before capping). Default 800; minimum 64. */
  maxLength?: number;
  /** Home directory masked to `~`. Default os.homedir(); injectable for deterministic tests. */
  homeDir?: string;
  /**
   * Path redaction policy for SDK diagnostics (dispatch 228-M, ASC-2). Default "all": every
   * absolute path is hidden — home-class paths as `~`, all other POSIX / Windows / custom-drive /
   * UNC paths as `[路径已隐藏]`. Pass "home" only to explicitly opt back into the legacy
   * diagnostics-only behaviour that kept non-home absolute paths readable.
   */
  pathMode?: "all" | "home";
  /** Upper bound of the per-key LRU table. Default 64; minimum 1. */
  maxKeys?: number;
  /** Minimum severity to process (debug < info < warn < error). Default "debug". */
  minLevel?: SanitizedSdkLogLevel;
}

const SDK_LOG_LEVEL_RANK: Record<SanitizedSdkLogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };
const SDK_LOG_DEFAULT_EVERY_N = 10;
const SDK_LOG_DEFAULT_HEARTBEAT_MS = 60_000;
const SDK_LOG_DEFAULT_MAX_LENGTH = 800;
const SDK_LOG_MIN_MAX_LENGTH = 64;
const SDK_LOG_DEFAULT_MAX_KEYS = 64;
const SDK_LOG_MAX_DEPTH = 6;
const SDK_LOG_MAX_KEYS_PER_OBJECT = 40;
const SDK_LOG_MAX_ITEMS = 40;
const SDK_LOG_MAX_STRING_CHARS = 4096;

const jsonString = (value: string): string => JSON.stringify(value) ?? '""';

/** Resolved SDK diagnostics path policy; anything other than the explicit "home" opt-in is "all". */
type SdkLogPathMode = "all" | "home";

/**
 * Every string value is redacted BEFORE JSON quoting/capping: JSON.stringify would otherwise
 * double Windows backslashes (C:\\Users\\…) and hide home paths from the final line redactor.
 * The uniform cap also bounds very long strings before serialization. Runs in the configured
 * pathMode ("all" by default since dispatch 228-M), so non-home absolute paths never reach the
 * serialized line either.
 */
function clipSdkLogString(value: string, homeDir: string, pathMode: SdkLogPathMode): string {
  return redactAndCapLogWithPathMode(value, SDK_LOG_MAX_STRING_CHARS, homeDir, pathMode);
}

/** Object keys are pre-redacted for the same escaped-backslash reason before JSON quoting. */
function sdkLogKeyString(key: string, homeDir: string, pathMode: SdkLogPathMode): string {
  return jsonString(redactAndCapLogWithPathMode(key, 240, homeDir, pathMode));
}

function serializeSdkLogArray(items: readonly unknown[], depth: number, seen: WeakSet<object>, homeDir: string, pathMode: SdkLogPathMode): string {
  const limit = Math.min(items.length, SDK_LOG_MAX_ITEMS);
  const parts: string[] = [];
  for (let i = 0; i < limit; i += 1) {
    parts.push(serializeSdkLogValue(items[i], depth + 1, seen, homeDir, pathMode));
  }
  if (items.length > limit) parts.push(jsonString(`[…${items.length - limit} more items]`));
  return `[${parts.join(",")}]`;
}

/**
 * Safe serialization of an Error: only stable identity fields (name/message/code), optional cause
 * and AggregateError errors are read. The raw `.stack` is NEVER read or emitted.
 */
function serializeSdkLogError(error: Error, depth: number, seen: WeakSet<object>, homeDir: string, pathMode: SdkLogPathMode): string {
  const parts: string[] = [];
  let name = "Error";
  let message = "";
  try {
    if (typeof error.name === "string" && error.name.length > 0) name = error.name;
  } catch {
    // hostile getter: keep the generic name
  }
  try {
    if (typeof error.message === "string") message = error.message;
  } catch {
    // hostile getter: keep the empty message
  }
  parts.push(`"name":${jsonString(clipSdkLogString(name, homeDir, pathMode))}`);
  parts.push(`"message":${jsonString(clipSdkLogString(message, homeDir, pathMode))}`);
  try {
    const rawCode = (error as { code?: unknown }).code;
    if (typeof rawCode === "string" || typeof rawCode === "number") {
      parts.push(`"code":${jsonString(clipSdkLogString(String(rawCode), homeDir, pathMode))}`);
    }
  } catch {
    // ignore unreadable code
  }
  try {
    const cause = (error as { cause?: unknown }).cause;
    if (cause !== undefined) parts.push(`"cause":${serializeSdkLogValue(cause, depth + 1, seen, homeDir, pathMode)}`);
  } catch {
    // ignore unreadable cause
  }
  try {
    const errors = (error as { errors?: unknown }).errors;
    if (Array.isArray(errors)) parts.push(`"errors":${serializeSdkLogArray(errors, depth + 1, seen, homeDir, pathMode)}`);
  } catch {
    // ignore unreadable aggregate errors
  }
  return `{${parts.join(",")}}`;
}

function serializeSdkLogObject(obj: object, depth: number, seen: WeakSet<object>, homeDir: string, pathMode: SdkLogPathMode): string {
  let keys: string[];
  try {
    keys = Object.keys(obj);
  } catch {
    return jsonString("[unserializable]");
  }
  const limit = Math.min(keys.length, SDK_LOG_MAX_KEYS_PER_OBJECT);
  const parts: string[] = [];
  for (let i = 0; i < limit; i += 1) {
    const key = keys[i] as string;
    let valueText: string;
    if (key === "stack") {
      valueText = jsonString("[stack omitted]");
    } else if (isSensitiveKeyName(key)) {
      // Defense in depth: sensitive-looking keys are masked regardless of value type (number,
      // boolean, nested object). The unified line redaction below still handles key/value text.
      valueText = jsonString("<REDACTED>");
    } else {
      let prop: unknown;
      try {
        prop = (obj as Record<string, unknown>)[key];
      } catch {
        prop = undefined;
        valueText = jsonString("[unreadable]");
        parts.push(`${sdkLogKeyString(key, homeDir, pathMode)}:${valueText}`);
        continue;
      }
      valueText = serializeSdkLogValue(prop, depth + 1, seen, homeDir, pathMode);
    }
    parts.push(`${sdkLogKeyString(key, homeDir, pathMode)}:${valueText}`);
  }
  if (keys.length > limit) {
    parts.push(`${jsonString("…")}:${jsonString(`[${keys.length - limit} more keys]`)}`);
  }
  return `{${parts.join(",")}}`;
}

function serializeSdkLogValue(value: unknown, depth: number, seen: WeakSet<object>, homeDir: string, pathMode: SdkLogPathMode): string {
  try {
    if (value === null) return "null";
    if (value === undefined) return jsonString("[undefined]");
    const kind = typeof value;
    if (kind === "string") return jsonString(clipSdkLogString(value as string, homeDir, pathMode));
    if (kind === "number") return Number.isFinite(value as number) ? String(value) : jsonString(String(value));
    if (kind === "boolean") return value ? "true" : "false";
    if (kind === "bigint") return jsonString(`${String(value)}n`);
    if (kind === "symbol" || kind === "function") return jsonString(`[${kind}]`);
    if (depth >= SDK_LOG_MAX_DEPTH) return jsonString("[depth-limit]");
    const obj = value as object;
    if (seen.has(obj)) return jsonString("[Circular]");
    seen.add(obj);
    try {
      if (obj instanceof Error) return serializeSdkLogError(obj, depth, seen, homeDir, pathMode);
      if (obj instanceof Date) {
        const time = obj.getTime();
        return jsonString(Number.isFinite(time) ? obj.toISOString() : "[Invalid Date]");
      }
      if (obj instanceof RegExp) return jsonString(clipSdkLogString(String(obj), homeDir, pathMode));
      if (Array.isArray(obj)) return serializeSdkLogArray(obj, depth, seen, homeDir, pathMode);
      if (obj instanceof Set) {
        const parts: string[] = [];
        let index = 0;
        for (const item of obj) {
          if (index >= SDK_LOG_MAX_ITEMS) {
            parts.push(jsonString(`[…${obj.size - index} more items]`));
            break;
          }
          parts.push(serializeSdkLogValue(item, depth + 1, seen, homeDir, pathMode));
          index += 1;
        }
        return `[${parts.join(",")}]`;
      }
      if (obj instanceof Map) {
        const parts: string[] = [];
        let index = 0;
        for (const [entryKey, entryValue] of obj) {
          if (index >= SDK_LOG_MAX_ITEMS) {
            parts.push(jsonString(`[…${obj.size - index} more entries]`));
            break;
          }
          parts.push(`[${serializeSdkLogValue(entryKey, depth + 1, seen, homeDir, pathMode)},${serializeSdkLogValue(entryValue, depth + 1, seen, homeDir, pathMode)}]`);
          index += 1;
        }
        return `{${jsonString("[Map]")}:[${parts.join(",")}]}`;
      }
      return serializeSdkLogObject(obj, depth, seen, homeDir, pathMode);
    } finally {
      seen.delete(obj);
    }
  } catch {
    return jsonString("[unserializable]");
  }
}

/** Raw (pre-redaction) one-line text for one SDK logger call; always passed through redactAndCapLogWithPathMode. */
function formatSdkLogRaw(obj: unknown, msg: unknown, homeDir: string, pathMode: SdkLogPathMode): string {
  const parts: string[] = [];
  if (typeof msg === "string") {
    if (msg.length > 0) parts.push(msg);
  } else if (msg !== undefined) {
    parts.push(serializeSdkLogValue(msg, 0, new WeakSet<object>(), homeDir, pathMode));
  }
  if (obj !== undefined) parts.push(serializeSdkLogValue(obj, 0, new WeakSet<object>(), homeDir, pathMode));
  return parts.length > 0 ? parts.join(" ") : "SDK event";
}

/** Stable throttle key part for msg: redacted, then volatile UUID/timestamp tokens folded. */
function normalizeSdkLogMessageForKey(msg: string, homeDir: string, pathMode: SdkLogPathMode): string {
  return redactAndCapLogWithPathMode(msg, 240, homeDir, pathMode)
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<id>")
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?\b/g, "<time>")
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?\b/g, "<time>")
    .replace(/\s+/g, " ")
    .trim();
}

interface SdkErrorIdentity {
  name?: string;
  code?: string;
}

/** Extract only stable error name/code from an Error or SDK `{err|error|cause}` wrapper (never message/path). */
function sdkErrorIdentity(value: unknown, depth = 0): SdkErrorIdentity {
  if (depth > 3 || !value || typeof value !== "object") return {};
  const rec = value as Record<string, unknown>;
  let name: string | undefined;
  let code: string | undefined;
  try {
    if (typeof rec.name === "string" && rec.name.trim()) name = rec.name.trim();
    const rawCode = rec.code;
    if (typeof rawCode === "string" && rawCode.trim()) code = rawCode.trim();
    else if (typeof rawCode === "number" && Number.isFinite(rawCode)) code = String(rawCode);
  } catch {
    // hostile getters: no identity
  }
  if (name || code) return { ...(name ? { name } : {}), ...(code ? { code } : {}) };
  for (const field of ["err", "error", "cause"] as const) {
    try {
      const nested = rec[field];
      if (nested && typeof nested === "object") {
        const nestedIdentity = sdkErrorIdentity(nested, depth + 1);
        if (nestedIdentity.name || nestedIdentity.code) return nestedIdentity;
      }
    } catch {
      // ignore hostile nested getter
    }
  }
  return value instanceof Error ? { name: "Error" } : {};
}

/** Stable key: level + normalized msg, or error name/code when msg is absent. Never includes data values. */
function sdkLogThrottleKey(level: SanitizedSdkLogLevel, obj: unknown, msg: unknown, homeDir: string, pathMode: SdkLogPathMode): string {
  const messageKey = typeof msg === "string" && msg.trim().length > 0 ? normalizeSdkLogMessageForKey(msg, homeDir, pathMode) : "";
  if (messageKey) return `${level}\u0000msg:${messageKey}`;
  const identity = sdkErrorIdentity(obj);
  return `${level}\u0000error:${identity.name ?? "Error"}:${identity.code ?? "no-code"}`;
}

const defaultSanitizedSdkSink = (line: string, level: SanitizedSdkLogLevel): void => {
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else if (level === "info") console.info(line);
  else console.debug(line);
};

/**
 * DSH-07 / C-04 / ASC-04 shared SDK logger. Zero dependencies beyond this module's builtins +
 * `redactPrivateText`/`redactAndCapLogWithPathMode`; purely functional per instance, injectable
 * sink/clock.
 *
 * Every call:
 *   1. computes a stable key (level + normalized msg, else error name/code);
 *   2. applies per-key consecutive-failure throttling: the FIRST occurrence is always emitted,
 *      then every Nth occurrence (`everyN`, default 10) OR when `heartbeatMs` (default 60s)
 *      elapsed since the key's last emitted line; periodic lines carry `[throttled: N
 *      suppressed, total M]` so operators see how much was folded;
 *   3. serializes msg + data safely (Error.stack is never read; circular/throwing/BigInt values
 *      are handled; sensitive-looking object keys are masked) and passes the whole line through
 *      `redactAndCapLogWithPathMode` in `pathMode` (dispatch 228-M: default "all", so home paths
 *      → `~`, every other absolute POSIX/Windows/custom-drive/UNC path → `[路径已隐藏]`,
 *      credentials including whole PEM private-key blocks → `<REDACTED>`, emails masked, newlines
 *      folded, truncation marker counted within maxLength; explicit `pathMode: "home"` is the
 *      legacy diagnostics opt-in).
 * Call `reset()` on reconnect/health recovery to clear the key table so the next failure logs
 * immediately again. The key table is an LRU bounded at `maxKeys` (default 64). A failing sink
 * or serializer never throws into the SDK.
 */
export function createSanitizedSdkLogger(options: SanitizedSdkLoggerOptions = {}): SanitizedSdkLogger {
  const sink = typeof options.sink === "function" ? options.sink : defaultSanitizedSdkSink;
  const everyN = typeof options.everyN === "number" && Number.isFinite(options.everyN)
    ? Math.max(0, Math.floor(options.everyN))
    : SDK_LOG_DEFAULT_EVERY_N;
  const heartbeatMs = typeof options.heartbeatMs === "number" && Number.isFinite(options.heartbeatMs)
    ? options.heartbeatMs
    : SDK_LOG_DEFAULT_HEARTBEAT_MS;
  const nowFn = typeof options.now === "function" ? options.now : Date.now;
  const maxLength = typeof options.maxLength === "number" && Number.isFinite(options.maxLength)
    ? Math.max(SDK_LOG_MIN_MAX_LENGTH, Math.floor(options.maxLength))
    : SDK_LOG_DEFAULT_MAX_LENGTH;
  const homeDir = typeof options.homeDir === "string" && options.homeDir.length > 0 ? options.homeDir : homedir();
  const pathMode: SdkLogPathMode = options.pathMode === "home" ? "home" : "all";
  const maxKeys = typeof options.maxKeys === "number" && Number.isFinite(options.maxKeys)
    ? Math.max(1, Math.floor(options.maxKeys))
    : SDK_LOG_DEFAULT_MAX_KEYS;
  const minRank = options.minLevel && Object.prototype.hasOwnProperty.call(SDK_LOG_LEVEL_RANK, options.minLevel)
    ? SDK_LOG_LEVEL_RANK[options.minLevel]
    : SDK_LOG_LEVEL_RANK.debug;

  const counters = new Map<string, { count: number; suppressed: number; lastEmittedAt: number }>();
  let emittedTotal = 0;
  let suppressedTotal = 0;

  const emitLine = (level: SanitizedSdkLogLevel, line: string): void => {
    try {
      sink(line, level);
    } catch {
      // Logging must never break the SDK / plugin runtime.
    }
  };

  const record = (level: SanitizedSdkLogLevel) => (obj: object, msg?: string): void => {
    if (SDK_LOG_LEVEL_RANK[level] < minRank) return;
    try {
      const key = sdkLogThrottleKey(level, obj, msg, homeDir, pathMode);
      const clockRaw = nowFn();
      const nowMs = typeof clockRaw === "number" && Number.isFinite(clockRaw) ? clockRaw : Date.now();
      let state = counters.get(key);
      if (state) {
        counters.delete(key);
      } else {
        state = { count: 0, suppressed: 0, lastEmittedAt: 0 };
      }
      counters.set(key, state);
      while (counters.size > maxKeys) {
        const oldest = counters.keys().next().value as string | undefined;
        if (oldest === undefined) break;
        counters.delete(oldest);
      }
      state.count += 1;
      const isFirst = state.count === 1;
      const dueByCount = everyN > 0 && state.count % everyN === 0;
      const dueByHeartbeat = !isFirst && heartbeatMs > 0 && state.lastEmittedAt > 0 && nowMs - state.lastEmittedAt >= heartbeatMs;
      if (!isFirst && !dueByCount && !dueByHeartbeat) {
        state.suppressed += 1;
        suppressedTotal += 1;
        return;
      }
      const suppressedSinceLast = state.suppressed;
      state.suppressed = 0;
      state.lastEmittedAt = nowMs;
      const prefix = `[sdk:${level}] `;
      const suffix = isFirst ? "" : ` [throttled: ${suppressedSinceLast} suppressed, total ${state.count}]`;
      const bodyBudget = Math.max(1, maxLength - prefix.length - suffix.length);
      let body: string;
      try {
        body = redactAndCapLogWithPathMode(formatSdkLogRaw(obj, msg, homeDir, pathMode), bodyBudget, homeDir, pathMode);
      } catch {
        body = "[unserializable SDK log]";
      }
      const line = `${prefix}${body}${suffix}`;
      emittedTotal += 1;
      emitLine(level, line);
    } catch {
      emittedTotal += 1;
      emitLine(level, `[sdk:${level}] [unserializable SDK log]`);
    }
  };

  return {
    debug: record("debug"),
    info: record("info"),
    warn: record("warn"),
    error: record("error"),
    reset: (): void => {
      counters.clear();
    },
    stats: (): SanitizedSdkLoggerStats => ({
      emitted: emittedTotal,
      suppressed: suppressedTotal,
      trackedKeys: counters.size,
    }),
  };
}
