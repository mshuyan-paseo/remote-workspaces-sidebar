/**
 * R147 — unified Workbench QA review contract for the sidebar.
 *
 * Authority (in priority order):
 *   1. `metadata["session-workbench-qa"]` v1 — present own key (even explicit
 *      `null`/`undefined`) is the ONLY source. A valid empty review is the
 *      authoritative "no todo"; corrupt / foreign-owner / Proxy / archived
 *      documents fail closed and NEVER fall back to legacy.
 *   2. Only when the new key is completely absent: legacy R140 strict
 *      `metadata["session-workbench-choices"]` + legacy R122
 *      `metadata["session-workbench-qa-answers"]` (only `read: false` items
 *      count as unread assistant answers).
 *
 * The cross-repo input is `review`; counts are recomputed live at any `now`:
 *   pending  := awaitingExpiresAt !== null && awaitingExpiresAt > now
 *   unread   := !pending && unreadAssistant === true
 *   actionable := pendingCount + unreadCount > 0
 *   earliestExpiresAt := min(awaitingExpiresAt where awaitingExpiresAt > now)
 * Pure blue unread items never arm an expiry timer; when an awaiting item
 * expires with unreadAssistant=true it simply stays actionable as unread.
 *
 * ZERO imports of Node builtins — bundled into browser / React Native. Proxy
 * detection uses the optional guarded `process.getBuiltinModule("node:util")`
 * check (no static import) and strict objects mirror R140's get -> parse ->
 * `key in obj` presence timing with live array loops.
 */
import { readPendingChoiceExpiries } from "./session-workbench-choices.ts";

export const SESSION_WORKBENCH_QA_METADATA_KEY = "session-workbench-qa";
export const SESSION_WORKBENCH_QA_ANSWERS_METADATA_KEY = "session-workbench-qa-answers";
export const MAX_WORKBENCH_REVIEW_ITEMS = 40;
export const MAX_QA_TOPIC_ID_DIGITS = 9;

const TOPIC_ID_RE = /^qa-[1-9]\d{0,8}$/;
const ANSWER_ID_RE = /^qa-[1-9]\d{0,8}$/;
const QA_AGENT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
const QA_DOC_KEYS: ReadonlySet<string> = new Set([
  "version", "agentId", "revision", "nextSeq", "archivedAt", "updatedAt", "review", "topics",
]);
const QA_REVIEW_KEYS: ReadonlySet<string> = new Set([
  "alertRevision", "pendingCount", "unreadCount", "actionableCount", "earliestExpiresAt", "items",
]);
const QA_ITEM_KEYS: ReadonlySet<string> = new Set(["topicId", "unreadAssistant", "awaitingExpiresAt"]);
const SUMMARY_KEYS: ReadonlySet<string> = new Set(["source", "items"]);
const SUMMARY_ITEM_KEYS: ReadonlySet<string> = new Set(["unreadAssistant", "awaitingExpiresAt"]);
const LEGACY_DOC_KEYS: ReadonlySet<string> = new Set(["version", "agentId", "seq", "order", "items"]);
const LEGACY_ITEM_KEYS: ReadonlySet<string> = new Set([
  "answerId", "question", "summary", "answer", "detail", "read", "readAt", "createdAt", "updatedAt",
]);

export type WorkbenchReviewSource = "qa-v1" | "legacy";

/** Compact display-only item crossing the light wire (never topicId/title/body/card payload). */
export interface WorkbenchReviewItem {
  readonly unreadAssistant: boolean;
  readonly awaitingExpiresAt: number | null;
}

/** Compact display-only review summary carried by `encodeSessionGroup`. */
export interface WorkbenchReviewSummary {
  readonly source: WorkbenchReviewSource;
  readonly items: readonly WorkbenchReviewItem[];
}

export interface WorkbenchReviewStatus {
  readonly actionable: boolean;
  readonly pendingCount: number;
  readonly unreadCount: number;
  readonly actionableCount: number;
  readonly earliestExpiresAt: number | null;
}

export const EMPTY_WORKBENCH_REVIEW_STATUS: WorkbenchReviewStatus = Object.freeze({
  actionable: false,
  pendingCount: 0,
  unreadCount: 0,
  actionableCount: 0,
  earliestExpiresAt: null,
});

interface QaReviewItemSnapshot {
  readonly topicId: string;
  readonly unreadAssistant: boolean;
  readonly awaitingExpiresAt: number | null;
}
interface QaReviewSnapshot {
  readonly alertRevision: number;
  readonly pendingCount: number;
  readonly unreadCount: number;
  readonly actionableCount: number;
  readonly earliestExpiresAt: number | null;
  readonly items: readonly QaReviewItemSnapshot[];
}
interface QaV1DocSnapshot {
  readonly version: 1;
  readonly agentId: string;
  readonly revision: number;
  readonly nextSeq: number;
  readonly archivedAt: number | null;
  readonly updatedAt: number;
  readonly review: QaReviewSnapshot;
}

interface LegacyQaAnswersSnapshot {
  readonly agentId: string;
  readonly unreadCount: number;
}

// ---------------------------------------------------------------------------
// Shared strict-parse primitives (R140-compatible timing, zero side effects)
// ---------------------------------------------------------------------------
function isProxyValue(value: unknown): boolean {
  const runtime = (globalThis as {
    process?: { getBuiltinModule?: (id: string) => unknown };
  }).process;
  if (!runtime || typeof runtime.getBuiltinModule !== "function") return false;
  try {
    const util = runtime.getBuiltinModule("node:util") as {
      types?: { isProxy?: (candidate: unknown) => boolean };
    } | undefined;
    return typeof util?.types?.isProxy === "function" && util.types.isProxy(value);
  } catch {
    return false;
  }
}

function isStrictObjectInput(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSafeNonNegInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isFiniteNow(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function hasOnlyEnumerableKnownKeys(record: Record<string, unknown>, allowed: ReadonlySet<string>): boolean {
  for (const key in record) {
    if (!allowed.has(key)) return false;
  }
  return true;
}

/** ① one live get; ② full nested validation; ③ required presence checked only afterwards. */
function parseRequiredField<T>(
  input: Record<string, unknown>,
  key: string,
  parse: (raw: unknown) => T | null,
): T | null {
  const raw = input[key];
  const parsed = parse(raw);
  if (parsed === null) return null;
  if (!(key in input)) return null;
  return parsed;
}

/** Required nullable safe non-negative integer: null or safeNonNegInt, then final presence. */
function parseRequiredNullableInt(input: Record<string, unknown>, key: string): number | null | undefined {
  const raw = input[key];
  let parsed: number | null;
  if (raw === null) parsed = null;
  else if (isSafeNonNegInt(raw)) parsed = raw;
  else return undefined;
  if (!(key in input)) return undefined;
  return parsed;
}

/** Real Zod `$ZodArray` live-loop timing for ordinary non-Proxy arrays. */
function validateArrayElements<T>(
  value: unknown,
  maxItems: number,
  parseElement: (raw: unknown) => T | null,
): readonly T[] | null {
  if (isProxyValue(value)) return null;
  if (!Array.isArray(value)) return null;
  const source = value as readonly unknown[];
  const entryLength = source.length;
  if (typeof entryLength !== "number" || !Number.isSafeInteger(entryLength) || entryLength < 0 || entryLength > maxItems) return null;
  const parsedItems: T[] = [];
  for (let index = 0; ; index += 1) {
    const liveLength = source.length;
    if (typeof liveLength !== "number" || !Number.isSafeInteger(liveLength) || liveLength < 0 || liveLength > maxItems) return null;
    if (!(index < liveLength)) break;
    const rawElement = source[index];
    const parsedElement = parseElement(rawElement);
    if (parsedElement === null) return null;
    parsedItems.push(parsedElement);
  }
  return Object.freeze(parsedItems);
}

function codePointLength(value: string): number {
  const units = value.length;
  if (units < 2) return units;
  let count = units;
  for (let index = 0; index < units - 1; index += 1) {
    const high = value.charCodeAt(index);
    const low = value.charCodeAt(index + 1);
    if ((high & 0xfc00) === 0xd800 && (low & 0xfc00) === 0xdc00) {
      count -= 1;
      index += 1;
    }
  }
  return count;
}

function trimmedBoundedCodePoints(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const length = codePointLength(trimmed);
  return length >= min && length <= max ? trimmed : null;
}

function boundedCodePoints(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const length = codePointLength(value);
  return length >= min && length <= max ? value : null;
}

function isPlainRecord(value: unknown): value is Record<PropertyKey, unknown> {
  if (isProxyValue(value)) return false;
  if (!isStrictObjectInput(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

// ---------------------------------------------------------------------------
// R147 QA v1 strict parser (top-level + review)
// ---------------------------------------------------------------------------
function parseQaReviewItem(raw: unknown): QaReviewItemSnapshot | null {
  if (isProxyValue(raw)) return null;
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  const topicId = parseRequiredField(input, "topicId", (value) =>
    typeof value === "string" && TOPIC_ID_RE.test(value) ? value : null);
  if (topicId === null) return null;
  const unreadAssistant = parseRequiredField(input, "unreadAssistant", (value) =>
    typeof value === "boolean" ? value : null);
  if (unreadAssistant === null) return null;
  const awaitingExpiresAt = parseRequiredNullableInt(input, "awaitingExpiresAt");
  if (awaitingExpiresAt === undefined) return null;
  if (!hasOnlyEnumerableKnownKeys(input, QA_ITEM_KEYS)) return null;
  return Object.freeze({ topicId, unreadAssistant, awaitingExpiresAt });
}

function parseQaReview(raw: unknown): QaReviewSnapshot | null {
  if (isProxyValue(raw)) return null;
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  const alertRevision = parseRequiredField(input, "alertRevision", (value) => isSafeNonNegInt(value) ? value : null);
  if (alertRevision === null) return null;
  const pendingCount = parseRequiredField(input, "pendingCount", (value) => isSafeNonNegInt(value) ? value : null);
  if (pendingCount === null) return null;
  const unreadCount = parseRequiredField(input, "unreadCount", (value) => isSafeNonNegInt(value) ? value : null);
  if (unreadCount === null) return null;
  const actionableCount = parseRequiredField(input, "actionableCount", (value) => isSafeNonNegInt(value) ? value : null);
  if (actionableCount === null) return null;
  const earliestExpiresAt = parseRequiredNullableInt(input, "earliestExpiresAt");
  if (earliestExpiresAt === undefined) return null;
  const seen = new Set<string>();
  const items = parseRequiredField(input, "items", (value) =>
    validateArrayElements(value, MAX_WORKBENCH_REVIEW_ITEMS, (element) => {
      const item = parseQaReviewItem(element);
      if (item === null) return null;
      if (seen.has(item.topicId)) return null;
      seen.add(item.topicId);
      return item;
    }));
  if (items === null) return null;
  if (!hasOnlyEnumerableKnownKeys(input, QA_REVIEW_KEYS)) return null;
  return Object.freeze({ alertRevision, pendingCount, unreadCount, actionableCount, earliestExpiresAt, items });
}

/**
 * `topics` is the QA plugin's full private document body; the sidebar never
 * reads or projects its content, but the whole document must still be a
 * bounded plain-JSON container so corrupt/Proxy/accessor payloads cannot slip
 * past strict whole-document validation. Array or plain record accepted.
 */
function validateTopicsJson(raw: unknown): boolean {
  if (isProxyValue(raw)) return false;
  if (!Array.isArray(raw) && !isPlainRecord(raw)) return false;
  const budget = { nodes: 0 };
  const MAX_NODES = 20000;
  const MAX_DEPTH = 16;
  const visit = (value: unknown, depth: number): boolean => {
    budget.nodes += 1;
    if (budget.nodes > MAX_NODES || depth > MAX_DEPTH) return false;
    if (value === null) return true;
    const kind = typeof value;
    if (kind === "string" || kind === "boolean") return true;
    if (kind === "number") return Number.isFinite(value);
    if (kind !== "object") return false;
    if (isProxyValue(value)) return false;
    if (Array.isArray(value)) {
      const length = value.length;
      if (!Number.isSafeInteger(length) || length < 0 || length > 5000) return false;
      for (let index = 0; index < length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(value, index);
        if (!descriptor) return false;
        if ("get" in descriptor || "set" in descriptor) return false;
        if (!visit(descriptor.value, depth + 1)) return false;
      }
      return true;
    }
    const record = value as Record<PropertyKey, unknown>;
    const proto = Object.getPrototypeOf(record);
    if (proto !== Object.prototype && proto !== null) return false;
    const keys = Reflect.ownKeys(record);
    for (const key of keys) {
      if (typeof key === "symbol") return false;
      if (key === "__proto__") return false;
      const descriptor = Object.getOwnPropertyDescriptor(record, key);
      if (!descriptor) return false;
      if ("get" in descriptor || "set" in descriptor) return false;
      if (!visit(descriptor.value, depth + 1)) return false;
    }
    return true;
  };
  try {
    return visit(raw, 0);
  } catch {
    return false;
  }
}

function parseQaV1Doc(raw: unknown): QaV1DocSnapshot | null {
  if (isProxyValue(raw)) return null;
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  const version = parseRequiredField(input, "version", (value) => value === 1 ? 1 : null);
  if (version === null) return null;
  const agentId = parseRequiredField(input, "agentId", (value) => boundedCodePoints(value, 1, 256));
  if (agentId === null) return null;
  const revision = parseRequiredField(input, "revision", (value) => isSafeNonNegInt(value) ? value : null);
  if (revision === null) return null;
  const nextSeq = parseRequiredField(input, "nextSeq", (value) =>
    isSafeNonNegInt(value) && value <= 999_999_999 ? value : null);
  if (nextSeq === null) return null;
  const archivedAt = parseRequiredNullableInt(input, "archivedAt");
  if (archivedAt === undefined) return null;
  const updatedAt = parseRequiredField(input, "updatedAt", (value) => isSafeNonNegInt(value) ? value : null);
  if (updatedAt === null) return null;
  const review = parseRequiredField(input, "review", parseQaReview);
  if (review === null) return null;
  const topics = parseRequiredField(input, "topics", (value) => validateTopicsJson(value) ? true : null);
  if (topics === null) return null;
  if (!hasOnlyEnumerableKnownKeys(input, QA_DOC_KEYS)) return null;
  return Object.freeze({ version: 1, agentId, revision, nextSeq, archivedAt, updatedAt, review });
}

// ---------------------------------------------------------------------------
// Legacy R122 session-workbench-qa-answers strict reader (read:false only)
// ---------------------------------------------------------------------------
interface LegacyItemSnapshot {
  readonly answerId: string;
  readonly read: boolean;
  readonly readAt: number | null;
}

function parseLegacyOptionalText(input: Record<string, unknown>, key: string, max: number): boolean {
  const raw = input[key];
  if (raw === undefined) return true;
  return trimmedBoundedCodePoints(raw, 0, max) !== null;
}

function parseLegacyAnswerItem(raw: unknown): LegacyItemSnapshot | null {
  if (isProxyValue(raw)) return null;
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  const answerId = parseRequiredField(input, "answerId", (value) =>
    typeof value === "string" && ANSWER_ID_RE.test(value) ? value : null);
  if (answerId === null) return null;
  const question = parseRequiredField(input, "question", (value) => trimmedBoundedCodePoints(value, 1, 200));
  if (question === null) return null;
  const rawSummary = input["summary"];
  if (rawSummary !== undefined && trimmedBoundedCodePoints(rawSummary, 0, 300) === null) return null;
  const answer = parseRequiredField(input, "answer", (value) => trimmedBoundedCodePoints(value, 1, 6000));
  if (answer === null) return null;
  const rawDetail = input["detail"];
  if (rawDetail !== undefined && trimmedBoundedCodePoints(rawDetail, 0, 4000) === null) return null;
  const read = parseRequiredField(input, "read", (value) => typeof value === "boolean" ? value : null);
  if (read === null) return null;
  const readAt = parseRequiredNullableInt(input, "readAt");
  if (readAt === undefined) return null;
  const createdAt = parseRequiredField(input, "createdAt", (value) => isSafeNonNegInt(value) ? value : null);
  if (createdAt === null) return null;
  const updatedAt = parseRequiredField(input, "updatedAt", (value) => isSafeNonNegInt(value) ? value : null);
  if (updatedAt === null) return null;
  if (!hasOnlyEnumerableKnownKeys(input, LEGACY_ITEM_KEYS)) return null;
  if (read) {
    if (typeof readAt !== "number") return null;
  } else if (readAt !== null) {
    return null;
  }
  return Object.freeze({ answerId, read, readAt });
}

function parseLegacyItemsRecord(raw: unknown): ReadonlyMap<string, LegacyItemSnapshot> | null {
  if (isProxyValue(raw)) return null;
  if (!isPlainRecord(raw)) return null;
  const keys = Reflect.ownKeys(raw);
  const items = new Map<string, LegacyItemSnapshot>();
  for (const key of keys) {
    if (typeof key !== "string" || !ANSWER_ID_RE.test(key)) return null;
    const descriptor = Object.getOwnPropertyDescriptor(raw, key);
    if (!descriptor) return null;
    if ("get" in descriptor || "set" in descriptor) return null;
    const parsed = parseLegacyAnswerItem(descriptor.value);
    if (parsed === null) return null;
    if (parsed.answerId !== key) return null;
    items.set(key, parsed);
  }
  return items;
}

function readLegacyQaAnswers(complete: unknown): LegacyQaAnswersSnapshot | null {
  try {
    if (isProxyValue(complete)) return null;
    if (!isStrictObjectInput(complete)) return null;
    const status = complete.status;
    if (isProxyValue(status)) return null;
    if (status === "closed") return null;
    if (complete.archivedAt != null) return null;
    const currentAgentId = complete.id;
    if (typeof currentAgentId !== "string" || currentAgentId.length === 0) return null;
    const metadata = complete.metadata;
    if (isProxyValue(metadata)) return null;
    if (!isStrictObjectInput(metadata)) return null;
    if (!Object.prototype.hasOwnProperty.call(metadata, SESSION_WORKBENCH_QA_ANSWERS_METADATA_KEY)) return null;
    const rawDoc = metadata[SESSION_WORKBENCH_QA_ANSWERS_METADATA_KEY];
    if (isProxyValue(rawDoc)) return null;
    if (!isPlainRecord(rawDoc)) return null;
    const doc = rawDoc as Record<string, unknown>;
    const version = parseRequiredField(doc, "version", (value) => value === 1 ? 1 : null);
    if (version === null) return null;
    const agentId = parseRequiredField(doc, "agentId", (value) =>
      typeof value === "string" && value.length >= 1 && value.length <= 256 && QA_AGENT_ID_RE.test(value) ? value : null);
    if (agentId === null) return null;
    const seq = parseRequiredField(doc, "seq", (value) => isSafeNonNegInt(value) ? value : null);
    if (seq === null) return null;
    const order = parseRequiredField(doc, "order", (value) =>
      validateArrayElements(value, 500, (id) => typeof id === "string" && ANSWER_ID_RE.test(id) ? id : null));
    if (order === null) return null;
    const items = parseRequiredField(doc, "items", parseLegacyItemsRecord);
    if (items === null) return null;
    if (!hasOnlyEnumerableKnownKeys(doc, LEGACY_DOC_KEYS)) return null;
    const seen = new Set<string>();
    for (const id of order) {
      if (seen.has(id)) return null;
      seen.add(id);
      if (!items.has(id)) return null;
    }
    if (order.length !== items.size) return null;
    for (const key of items.keys()) {
      if (!seen.has(key)) return null;
    }
    if (agentId !== currentAgentId) return null;
    let unreadCount = 0;
    for (const item of items.values()) if (item.read === false) unreadCount += 1;
    return Object.freeze({ agentId, unreadCount });
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Live review evaluation
// ---------------------------------------------------------------------------
function statusFromCounts(
  pendingCount: number,
  unreadCount: number,
  earliestExpiresAt: number | null,
): WorkbenchReviewStatus {
  const actionableCount = pendingCount + unreadCount;
  if (actionableCount === 0) return EMPTY_WORKBENCH_REVIEW_STATUS;
  return Object.freeze({
    actionable: true,
    pendingCount,
    unreadCount,
    actionableCount,
    earliestExpiresAt,
  });
}

/** Evaluate sanitized review items at `now`. Pure blue unread never contributes an expiry. */
export function evaluateWorkbenchReviewItems(
  items: readonly Pick<WorkbenchReviewItem, "unreadAssistant" | "awaitingExpiresAt">[],
  now: number,
): WorkbenchReviewStatus {
  if (!isFiniteNow(now) || !Array.isArray(items)) return EMPTY_WORKBENCH_REVIEW_STATUS;
  let pendingCount = 0;
  let unreadCount = 0;
  let earliestExpiresAt: number | null = null;
  for (const item of items) {
    if (!item || typeof item.unreadAssistant !== "boolean") continue;
    const awaiting = item.awaitingExpiresAt;
    const validAwaiting = typeof awaiting === "number" && Number.isSafeInteger(awaiting) && awaiting >= 0 ? awaiting : null;
    if (validAwaiting !== null && validAwaiting > now) {
      pendingCount += 1;
      if (earliestExpiresAt === null || validAwaiting < earliestExpiresAt) earliestExpiresAt = validAwaiting;
    } else if (item.unreadAssistant === true) {
      unreadCount += 1;
    }
  }
  return statusFromCounts(pendingCount, unreadCount, earliestExpiresAt);
}

/** Strict boundary parser for the compact light-wire summary. Malformed → null. */
export function parseWorkbenchReviewSummary(raw: unknown): WorkbenchReviewSummary | null {
  try {
    if (isProxyValue(raw)) return null;
    if (!isStrictObjectInput(raw)) return null;
    const sourceRaw = raw.source;
    if (sourceRaw !== "qa-v1" && sourceRaw !== "legacy") return null;
    const source: WorkbenchReviewSource = sourceRaw;
    const rawItems = raw.items;
    if (isProxyValue(rawItems)) return null;
    if (!Array.isArray(rawItems)) return null;
    const items = validateArrayElements(rawItems, MAX_WORKBENCH_REVIEW_ITEMS, (element) => {
      if (isProxyValue(element)) return null;
      if (!isStrictObjectInput(element)) return null;
      const unread = element.unreadAssistant;
      if (typeof unread !== "boolean") return null;
      const awaiting = element.awaitingExpiresAt;
      if (awaiting !== null && !isSafeNonNegInt(awaiting)) return null;
      if (!hasOnlyEnumerableKnownKeys(element, SUMMARY_ITEM_KEYS)) return null;
      return Object.freeze({ unreadAssistant: unread, awaitingExpiresAt: awaiting as number | null });
    });
    if (items === null) return null;
    if (!hasOnlyEnumerableKnownKeys(raw, SUMMARY_KEYS)) return null;
    return Object.freeze({ source, items });
  } catch {
    return null;
  }
}

export function workbenchReviewStatusFromSummary(summary: unknown, now: number): WorkbenchReviewStatus {
  const parsed = parseWorkbenchReviewSummary(summary);
  if (parsed === null) return EMPTY_WORKBENCH_REVIEW_STATUS;
  return evaluateWorkbenchReviewItems(parsed.items, now);
}

export function earliestWorkbenchReviewExpiresFromSummary(summary: unknown, now: number): number | null {
  return workbenchReviewStatusFromSummary(summary, now).earliestExpiresAt;
}

/**
 * Complete-snapshot evaluator. New key present → only new contract; new key
 * absent → legacy choices + legacy answers. Any throw/malformed/foreign owner
 * returns the empty status (never promotes, never falls back from new to old).
 */
export function workbenchReviewStatus(complete: unknown, now: number): WorkbenchReviewStatus {
  try {
    if (!isFiniteNow(now)) return EMPTY_WORKBENCH_REVIEW_STATUS;
    if (isProxyValue(complete)) return EMPTY_WORKBENCH_REVIEW_STATUS;
    if (!isStrictObjectInput(complete)) return EMPTY_WORKBENCH_REVIEW_STATUS;
    const status = complete.status;
    if (isProxyValue(status)) return EMPTY_WORKBENCH_REVIEW_STATUS;
    if (status === "closed") return EMPTY_WORKBENCH_REVIEW_STATUS;
    if (complete.archivedAt != null) return EMPTY_WORKBENCH_REVIEW_STATUS;
    const currentAgentId = complete.id;
    if (typeof currentAgentId !== "string" || currentAgentId.length === 0) return EMPTY_WORKBENCH_REVIEW_STATUS;
    const metadata = complete.metadata;
    if (isProxyValue(metadata)) return EMPTY_WORKBENCH_REVIEW_STATUS;
    if (!isStrictObjectInput(metadata)) return EMPTY_WORKBENCH_REVIEW_STATUS;

    if (Object.prototype.hasOwnProperty.call(metadata, SESSION_WORKBENCH_QA_METADATA_KEY)) {
      const rawDoc = metadata[SESSION_WORKBENCH_QA_METADATA_KEY];
      const doc = parseQaV1Doc(rawDoc);
      if (doc === null) return EMPTY_WORKBENCH_REVIEW_STATUS;
      if (doc.agentId !== currentAgentId) return EMPTY_WORKBENCH_REVIEW_STATUS;
      if (doc.archivedAt !== null) return EMPTY_WORKBENCH_REVIEW_STATUS;
      return evaluateWorkbenchReviewItems(doc.review.items, now);
    }

    // Legacy fallback only when the new key is completely absent.
    let pendingCount = 0;
    let unreadCount = 0;
    let earliestExpiresAt: number | null = null;
    try {
      const expiries = readPendingChoiceExpiries(complete);
      if (expiries) {
        for (const expiresAt of expiries) {
          if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt) || !(expiresAt > now)) continue;
          pendingCount += 1;
          if (earliestExpiresAt === null || expiresAt < earliestExpiresAt) earliestExpiresAt = expiresAt;
        }
      }
    } catch {
      // damaged legacy choices cannot promote; legacy answers remains an independent key
    }
    const answers = readLegacyQaAnswers(complete);
    if (answers !== null && answers.agentId === currentAgentId) unreadCount = answers.unreadCount;
    return statusFromCounts(pendingCount, unreadCount, earliestExpiresAt);
  } catch {
    return EMPTY_WORKBENCH_REVIEW_STATUS;
  }
}

export function hasWorkbenchReview(complete: unknown, now: number): boolean {
  return workbenchReviewStatus(complete, now).actionable;
}

export function earliestWorkbenchReviewExpiresAt(complete: unknown, now: number): number | null {
  return workbenchReviewStatus(complete, now).earliestExpiresAt;
}

/**
 * True only when the snapshot's own metadata object carries the exclusive new
 * key (value irrelevant: explicit null/undefined still counts as present).
 * Used by the light encoder to suppress legacy summaries when the new key is
 * present but corrupt, so the wire can never fall back to legacy promotion.
 */
export function hasOwnWorkbenchQaMetadataKey(source: unknown): boolean {
  try {
    if (isProxyValue(source)) return false;
    if (!isStrictObjectInput(source)) return false;
    const metadata = source.metadata;
    if (isProxyValue(metadata)) return false;
    if (!isStrictObjectInput(metadata)) return false;
    return Object.prototype.hasOwnProperty.call(metadata, SESSION_WORKBENCH_QA_METADATA_KEY);
  } catch {
    return false;
  }
}

function freezeSummary(source: WorkbenchReviewSource, items: readonly WorkbenchReviewItem[]): WorkbenchReviewSummary {
  const frozenItems = Object.freeze(items.map((item) => Object.freeze({
    unreadAssistant: item.unreadAssistant === true,
    awaitingExpiresAt: item.awaitingExpiresAt,
  })));
  return Object.freeze({ source, items: frozenItems });
}

/**
 * Light-wire projection (called once per immutable light snapshot at encode).
 * New key present valid → always `{source:"qa-v1", items}` (empty is explicit
 * authoritative empty; archived valid doc projects empty). New key present but
 * invalid/foreign → null (fail closed, no legacy). New key absent → compact
 * legacy projection only when there is something to evaluate.
 */
export function summarizeWorkbenchReview(source: unknown): WorkbenchReviewSummary | null {
  try {
    if (isProxyValue(source)) return null;
    if (!isStrictObjectInput(source)) return null;
    const status = source.status;
    if (isProxyValue(status)) return null;
    if (status === "closed") return null;
    if (source.archivedAt != null) return null;
    const currentAgentId = source.id;
    if (typeof currentAgentId !== "string" || currentAgentId.length === 0) return null;
    const metadata = source.metadata;
    if (isProxyValue(metadata)) return null;
    if (!isStrictObjectInput(metadata)) return null;

    if (Object.prototype.hasOwnProperty.call(metadata, SESSION_WORKBENCH_QA_METADATA_KEY)) {
      const rawDoc = metadata[SESSION_WORKBENCH_QA_METADATA_KEY];
      const doc = parseQaV1Doc(rawDoc);
      if (doc === null || doc.agentId !== currentAgentId) return null;
      if (doc.archivedAt !== null) return freezeSummary("qa-v1", []);
      return freezeSummary("qa-v1", doc.review.items.map((item) => ({
        unreadAssistant: item.unreadAssistant,
        awaitingExpiresAt: item.awaitingExpiresAt,
      })));
    }

    const items: WorkbenchReviewItem[] = [];
    try {
      const expiries = readPendingChoiceExpiries(source);
      if (expiries) {
        for (const expiresAt of expiries) {
          if (typeof expiresAt === "number" && Number.isSafeInteger(expiresAt) && expiresAt >= 0) {
            items.push({ unreadAssistant: false, awaitingExpiresAt: expiresAt });
          }
        }
      }
    } catch {
      // damaged legacy choices contribute nothing; legacy answers is independent
    }
    const answers = readLegacyQaAnswers(source);
    if (answers !== null && answers.agentId === currentAgentId) {
      for (let index = 0; index < answers.unreadCount; index += 1) {
        items.push({ unreadAssistant: true, awaitingExpiresAt: null });
      }
    }
    if (items.length === 0 || items.length > MAX_WORKBENCH_REVIEW_ITEMS) return null;
    return freezeSummary("legacy", items);
  } catch {
    return null;
  }
}
