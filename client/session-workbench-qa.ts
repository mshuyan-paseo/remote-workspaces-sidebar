/**
 * R147 — unified Workbench QA review contract for the sidebar (r2 hardened).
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
 * r2 (eagor-pc e3a943f6) R147-01/02 hardening:
 *   - Accessors/getters are NEVER executed. Every property/index read of a
 *     strict object or array goes through `Object.getOwnPropertyDescriptor`
 *     first and accepts only own ENUMERABLE DATA properties (`"value" in desc`,
 *     no get/set). An accessor is fail-closed with zero side effects.
 *   - Strict plain objects: `!Proxy && !Array && prototype ∈ {Object.prototype, null}`.
 *     Strict pure arrays: `!Proxy && Array.isArray && prototype === Array.prototype`.
 *   - All own keys (Reflect.ownKeys, including non-enumerable + Symbol keys)
 *     are validated: objects only whitelisted enumerable own data properties;
 *     arrays only standard `0..length-1` enumerable own data indices + `length`.
 *   - Object.prototype / Array.prototype are checked against their pristine
 *     own-key baseline (enumerable flags included) so enumerable string or
 *     Symbol pollution cannot bypass validation or fall back to legacy.
 *   - Legacy qa-answers uses the same own-data descriptor reads (item getters
 *     never run). Legacy summaries allow >40 unread items so 41+ legacy answers
 *     stay consistent between complete and light paths; QA v1 remains <=40.
 *
 * ZERO static imports of Node builtins; Proxy detection uses the optional
 * guarded `process.getBuiltinModule("node:util")?.types?.isProxy` check.
 */
import { readPendingChoiceExpiries } from "./session-workbench-choices.ts";

export const SESSION_WORKBENCH_QA_METADATA_KEY = "session-workbench-qa";
export const SESSION_WORKBENCH_QA_ANSWERS_METADATA_KEY = "session-workbench-qa-answers";
export const MAX_WORKBENCH_REVIEW_ITEMS = 40;
/** Legacy R122 answers / R140 choices can legitimately exceed 40 unread/pending items. */
export const MAX_LEGACY_WORKBENCH_REVIEW_ITEMS = 512;
export const MAX_QA_TOPIC_ID_DIGITS = 9;

const TOPIC_ID_RE = /^qa-[1-9]\d{0,8}$/;
const ANSWER_ID_RE = /^qa-[1-9]\d{0,8}$/;
const QA_AGENT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
const LEGACY_CHOICES_METADATA_KEY = "session-workbench-choices";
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
// Shared hardened primitives — descriptor-only reads, strict prototypes,
// prototype-pollution detection. Zero getter execution anywhere below.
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

interface PrototypeBaselineEntry {
  readonly enumerable: boolean;
}
const OBJECT_PROTOTYPE = Object.prototype;
const ARRAY_PROTOTYPE = Array.prototype;
function snapshotPrototypeBaseline(proto: object): ReadonlyMap<PropertyKey, PrototypeBaselineEntry> {
  const baseline = new Map<PropertyKey, PrototypeBaselineEntry>();
  for (const key of Reflect.ownKeys(proto)) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, key);
    baseline.set(key, Object.freeze({ enumerable: descriptor?.enumerable === true }));
  }
  return baseline;
}
// Captured once when this pure module is evaluated. Any later own key addition
// (string or Symbol, enumerable or hidden) or enumerability flip is pollution.
const OBJECT_PROTOTYPE_BASELINE = snapshotPrototypeBaseline(OBJECT_PROTOTYPE);
const ARRAY_PROTOTYPE_BASELINE = snapshotPrototypeBaseline(ARRAY_PROTOTYPE);

function prototypeMatchesBaseline(proto: object, baseline: ReadonlyMap<PropertyKey, PrototypeBaselineEntry>): boolean {
  let keys: PropertyKey[];
  try {
    keys = Reflect.ownKeys(proto);
  } catch {
    return false;
  }
  if (keys.length !== baseline.size) return false;
  for (const key of keys) {
    const expected = baseline.get(key);
    if (!expected) return false;
    const descriptor = Object.getOwnPropertyDescriptor(proto, key);
    if (!descriptor || descriptor.enumerable !== expected.enumerable) return false;
  }
  return true;
}

function prototypesUnpolluted(): boolean {
  return prototypeMatchesBaseline(OBJECT_PROTOTYPE, OBJECT_PROTOTYPE_BASELINE)
    && prototypeMatchesBaseline(ARRAY_PROTOTYPE, ARRAY_PROTOTYPE_BASELINE);
}

function isFiniteNow(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isSafeNonNegInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Strict plain object: non-Proxy, non-array, prototype exactly Object.prototype or null. */
function isStrictPlainObject(value: unknown): value is Record<PropertyKey, unknown> {
  if (isProxyValue(value)) return false;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  let proto: object | null;
  try {
    proto = Object.getPrototypeOf(value);
  } catch {
    return false;
  }
  return proto === OBJECT_PROTOTYPE || proto === null;
}

/**
 * Snapshot a strict plain object's own enumerable DATA properties. Reflect.ownKeys
 * inspects every own key (including non-enumerable + Symbol keys): any key not in
 * the whitelist, any Symbol, any accessor (getter/setter) or non-enumerable field
 * fails closed. Descriptor values are returned in a Map so later code never
 * touches the live object or invokes a getter.
 */
function snapshotStrictFields(raw: unknown, allowed: ReadonlySet<string>): ReadonlyMap<string, unknown> | null {
  try {
    if (!isStrictPlainObject(raw)) return null;
    if (!prototypesUnpolluted()) return null;
    const keys = Reflect.ownKeys(raw);
    const fields = new Map<string, unknown>();
    for (const key of keys) {
      if (typeof key !== "string" || !allowed.has(key)) return null;
      const descriptor = Object.getOwnPropertyDescriptor(raw, key);
      if (!descriptor) return null;
      if (!("value" in descriptor) || descriptor.get !== undefined || descriptor.set !== undefined) return null;
      if (descriptor.enumerable !== true) return null;
      fields.set(key, descriptor.value);
    }
    return fields;
  } catch {
    return null;
  }
}

const ABSENT = Symbol("r147-absent");
const INVALID = Symbol("r147-invalid");

/** Descriptor-only read of one own enumerable data property on an already-trusted plain object. */
function readOwnEnumerableData(target: Record<PropertyKey, unknown>, key: string): unknown {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(target, key);
    if (!descriptor) return ABSENT;
    if (!("value" in descriptor) || descriptor.get !== undefined || descriptor.set !== undefined) return INVALID;
    if (descriptor.enumerable !== true) return INVALID;
    return descriptor.value;
  } catch {
    return INVALID;
  }
}

/**
 * Validate a metadata container without executing any getter. Real Paseo
 * metadata is a plain JSON object: plain prototype, only own enumerable string
 * data properties. Other plugin keys are allowed; Symbol/non-enumerable/accessor
 * own entries fail closed for the new QA contract (no legacy fallback).
 */
function snapshotMetadataFields(metadata: unknown): ReadonlyMap<string, unknown> | null {
  try {
    if (!isStrictPlainObject(metadata)) return null;
    // Prototype cleanliness is checked once by inspectSourceRoot (or explicitly
    // by the hot complete-evaluator fast path) instead of repeating per object.
    const keys = Reflect.ownKeys(metadata);
    const fields = new Map<string, unknown>();
    for (const key of keys) {
      if (typeof key !== "string" || key === "__proto__") return null;
      const descriptor = Object.getOwnPropertyDescriptor(metadata, key);
      if (!descriptor) return null;
      if (!("value" in descriptor) || descriptor.get !== undefined || descriptor.set !== undefined) return null;
      if (descriptor.enumerable !== true) return null;
      fields.set(key, descriptor.value);
    }
    return fields;
  } catch {
    return null;
  }
}

interface SourceInspection {
  readonly status: string;
  readonly id: string;
  readonly archived: boolean;
  readonly metadataFields: ReadonlyMap<string, unknown>;
}

/**
 * Descriptor-only inspection of a complete/light agent snapshot root. No
 * getters on `status`/`id`/`archivedAt`/`metadata` are executed; non-plain root
 * or polluted prototypes fail closed (null → no promotion, no legacy fallback).
 */
function inspectSourceRoot(source: unknown, checkPrototypes = true): SourceInspection | null {
  try {
    if (!isStrictPlainObject(source)) return null;
    if (checkPrototypes && !prototypesUnpolluted()) return null;
    const status = readOwnEnumerableData(source, "status");
    if (typeof status !== "string") return null;
    const id = readOwnEnumerableData(source, "id");
    if (typeof id !== "string" || id.length === 0) return null;
    const archivedAt = readOwnEnumerableData(source, "archivedAt");
    if (archivedAt === INVALID) return null;
    const archived = archivedAt !== ABSENT && archivedAt !== null && archivedAt !== undefined;
    const metadata = readOwnEnumerableData(source, "metadata");
    if (metadata === INVALID || metadata === ABSENT) return null;
    const metadataFields = snapshotMetadataFields(metadata);
    if (metadataFields === null) return null;
    return { status, id, archived, metadataFields };
  } catch {
    return null;
  }
}

/**
 * Snapshot a strict pure array from own descriptors only. Rejects Proxies,
 * Array subclasses/custom prototypes, extra/hidden/Symbol properties, holes,
 * non-enumerable indices and accessor indices (without invoking them).
 */
function snapshotStrictArray(raw: unknown, maxItems: number): readonly unknown[] | null {
  try {
    if (isProxyValue(raw)) return null;
    if (!Array.isArray(raw)) return null;
    if (Object.getPrototypeOf(raw) !== ARRAY_PROTOTYPE) return null;
    if (!prototypesUnpolluted()) return null;
    const lengthDescriptor = Object.getOwnPropertyDescriptor(raw, "length");
    if (!lengthDescriptor || !("value" in lengthDescriptor)) return null;
    if (lengthDescriptor.get !== undefined || lengthDescriptor.set !== undefined) return null;
    const length = lengthDescriptor.value;
    if (typeof length !== "number" || !Number.isSafeInteger(length) || length < 0 || length > maxItems) return null;
    const keys = Reflect.ownKeys(raw);
    if (keys.length !== length + 1) return null;
    let sawLength = false;
    for (const key of keys) {
      if (key === "length") { sawLength = true; continue; }
      if (typeof key !== "string" || !/^(0|[1-9]\d*)$/.test(key)) return null;
      const index = Number(key);
      if (!Number.isSafeInteger(index) || index < 0 || index >= length) return null;
    }
    if (!sawLength) return null;
    const values: unknown[] = new Array(length);
    for (let index = 0; index < length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(raw, String(index));
      if (!descriptor) return null;
      if (!("value" in descriptor) || descriptor.get !== undefined || descriptor.set !== undefined) return null;
      if (descriptor.enumerable !== true) return null;
      values[index] = descriptor.value;
    }
    return Object.freeze(values);
  } catch {
    return null;
  }
}

function parseStrictArrayElements<T>(
  raw: unknown,
  maxItems: number,
  parseElement: (raw: unknown) => T | null,
): readonly T[] | null {
  const values = snapshotStrictArray(raw, maxItems);
  if (values === null) return null;
  const parsed: T[] = [];
  for (const value of values) {
    const element = parseElement(value);
    if (element === null) return null;
    parsed.push(element);
  }
  return Object.freeze(parsed);
}

function hasOnlyWhitelistedFields(fields: ReadonlyMap<string, unknown>, required: readonly string[]): boolean {
  for (const key of required) if (!fields.has(key)) return false;
  return true;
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

// ---------------------------------------------------------------------------
// R147 QA v1 strict parser (metadata + doc + review + topics), descriptor-only
// ---------------------------------------------------------------------------
function parseQaReviewItem(raw: unknown): QaReviewItemSnapshot | null {
  const fields = snapshotStrictFields(raw, QA_ITEM_KEYS);
  if (fields === null) return null;
  if (!hasOnlyWhitelistedFields(fields, ["topicId", "unreadAssistant", "awaitingExpiresAt"])) return null;
  const topicId = fields.get("topicId");
  if (typeof topicId !== "string" || !TOPIC_ID_RE.test(topicId)) return null;
  const unreadAssistant = fields.get("unreadAssistant");
  if (typeof unreadAssistant !== "boolean") return null;
  const awaitingExpiresAt = fields.get("awaitingExpiresAt");
  if (awaitingExpiresAt !== null && !isSafeNonNegInt(awaitingExpiresAt)) return null;
  return Object.freeze({ topicId, unreadAssistant, awaitingExpiresAt: awaitingExpiresAt as number | null });
}

function parseQaReview(raw: unknown): QaReviewSnapshot | null {
  const fields = snapshotStrictFields(raw, QA_REVIEW_KEYS);
  if (fields === null) return null;
  if (!hasOnlyWhitelistedFields(fields, ["alertRevision", "pendingCount", "unreadCount", "actionableCount", "earliestExpiresAt", "items"])) return null;
  const alertRevision = fields.get("alertRevision");
  const pendingCount = fields.get("pendingCount");
  const unreadCount = fields.get("unreadCount");
  const actionableCount = fields.get("actionableCount");
  if (!isSafeNonNegInt(alertRevision) || !isSafeNonNegInt(pendingCount) || !isSafeNonNegInt(unreadCount) || !isSafeNonNegInt(actionableCount)) return null;
  const earliestExpiresAt = fields.get("earliestExpiresAt");
  if (earliestExpiresAt !== null && !isSafeNonNegInt(earliestExpiresAt)) return null;
  const seen = new Set<string>();
  const items = parseStrictArrayElements(fields.get("items"), MAX_WORKBENCH_REVIEW_ITEMS, (element) => {
    const item = parseQaReviewItem(element);
    if (item === null) return null;
    if (seen.has(item.topicId)) return null;
    seen.add(item.topicId);
    return item;
  });
  if (items === null) return null;
  return Object.freeze({ alertRevision, pendingCount, unreadCount, actionableCount, earliestExpiresAt: earliestExpiresAt as number | null, items });
}

/**
 * `topics` is the QA plugin's full private document body; the sidebar never
 * reads or projects its content, but it must be a bounded plain-JSON container
 * validated through own descriptors only: no getters, no Proxy, no Symbol or
 * hidden keys, plain objects / pure arrays only.
 */
function validateTopicsJson(raw: unknown): boolean {
  if (isProxyValue(raw)) return false;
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
    if (!prototypesUnpolluted()) return false;
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== ARRAY_PROTOTYPE) return false;
      const lengthDescriptor = Object.getOwnPropertyDescriptor(value, "length");
      if (!lengthDescriptor || !("value" in lengthDescriptor) || lengthDescriptor.get !== undefined || lengthDescriptor.set !== undefined) return false;
      const length = lengthDescriptor.value;
      if (typeof length !== "number" || !Number.isSafeInteger(length) || length < 0 || length > 5000) return false;
      const keys = Reflect.ownKeys(value);
      if (keys.length !== length + 1) return false;
      let sawLength = false;
      for (const key of keys) {
        if (key === "length") { sawLength = true; continue; }
        if (typeof key !== "string" || !/^(0|[1-9]\d*)$/.test(key)) return false;
        const index = Number(key);
        if (!Number.isSafeInteger(index) || index < 0 || index >= length) return false;
      }
      if (!sawLength) return false;
      for (let index = 0; index < length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (!descriptor) return false;
        if (!("value" in descriptor) || descriptor.get !== undefined || descriptor.set !== undefined) return false;
        if (descriptor.enumerable !== true) return false;
        if (!visit(descriptor.value, depth + 1)) return false;
      }
      return true;
    }
    if (!isStrictPlainObject(value)) return false;
    const keys = Reflect.ownKeys(value);
    for (const key of keys) {
      if (typeof key !== "string" || key === "__proto__") return false;
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor) return false;
      if (!("value" in descriptor) || descriptor.get !== undefined || descriptor.set !== undefined) return false;
      if (descriptor.enumerable !== true) return false;
      if (!visit(descriptor.value, depth + 1)) return false;
    }
    return true;
  };
  try {
    if (!Array.isArray(raw) && !isStrictPlainObject(raw)) return false;
    return visit(raw, 0);
  } catch {
    return false;
  }
}

function parseQaV1Doc(raw: unknown): QaV1DocSnapshot | null {
  const fields = snapshotStrictFields(raw, QA_DOC_KEYS);
  if (fields === null) return null;
  if (!hasOnlyWhitelistedFields(fields, ["version", "agentId", "revision", "nextSeq", "archivedAt", "updatedAt", "review", "topics"])) return null;
  if (fields.get("version") !== 1) return null;
  const agentId = boundedCodePoints(fields.get("agentId"), 1, 256);
  if (agentId === null) return null;
  const revision = fields.get("revision");
  if (!isSafeNonNegInt(revision)) return null;
  const nextSeq = fields.get("nextSeq");
  if (!isSafeNonNegInt(nextSeq) || nextSeq > 999_999_999) return null;
  const archivedAt = fields.get("archivedAt");
  if (archivedAt !== null && !isSafeNonNegInt(archivedAt)) return null;
  const updatedAt = fields.get("updatedAt");
  if (!isSafeNonNegInt(updatedAt)) return null;
  const review = parseQaReview(fields.get("review"));
  if (review === null) return null;
  if (!validateTopicsJson(fields.get("topics"))) return null;
  return Object.freeze({ version: 1, agentId, revision, nextSeq, archivedAt: archivedAt as number | null, updatedAt, review });
}

// ---------------------------------------------------------------------------
// Legacy R122 session-workbench-qa-answers strict reader (descriptor-only)
// ---------------------------------------------------------------------------
interface LegacyItemSnapshot {
  readonly answerId: string;
  readonly read: boolean;
  readonly readAt: number | null;
}

function parseLegacyAnswerItem(raw: unknown): LegacyItemSnapshot | null {
  const fields = snapshotStrictFields(raw, LEGACY_ITEM_KEYS);
  if (fields === null) return null;
  if (!hasOnlyWhitelistedFields(fields, ["answerId", "question", "answer", "read", "readAt", "createdAt", "updatedAt"])) return null;
  const answerId = fields.get("answerId");
  if (typeof answerId !== "string" || !ANSWER_ID_RE.test(answerId)) return null;
  if (trimmedBoundedCodePoints(fields.get("question"), 1, 200) === null) return null;
  if (fields.has("summary") && trimmedBoundedCodePoints(fields.get("summary"), 0, 300) === null) return null;
  if (trimmedBoundedCodePoints(fields.get("answer"), 1, 6000) === null) return null;
  if (fields.has("detail") && trimmedBoundedCodePoints(fields.get("detail"), 0, 4000) === null) return null;
  const read = fields.get("read");
  if (typeof read !== "boolean") return null;
  const readAt = fields.get("readAt");
  if (readAt !== null && !isSafeNonNegInt(readAt)) return null;
  if (read && typeof readAt !== "number") return null;
  if (!read && readAt !== null) return null;
  if (!isSafeNonNegInt(fields.get("createdAt")) || !isSafeNonNegInt(fields.get("updatedAt"))) return null;
  return Object.freeze({ answerId, read, readAt: readAt as number | null });
}

function parseLegacyItemsRecord(raw: unknown): ReadonlyMap<string, LegacyItemSnapshot> | null {
  try {
    if (!isStrictPlainObject(raw)) return null;
    if (!prototypesUnpolluted()) return null;
    const keys = Reflect.ownKeys(raw);
    const items = new Map<string, LegacyItemSnapshot>();
    for (const key of keys) {
      if (typeof key !== "string" || !ANSWER_ID_RE.test(key)) return null;
      const descriptor = Object.getOwnPropertyDescriptor(raw, key);
      if (!descriptor) return null;
      if (!("value" in descriptor) || descriptor.get !== undefined || descriptor.set !== undefined) return null;
      if (descriptor.enumerable !== true) return null;
      const parsed = parseLegacyAnswerItem(descriptor.value);
      if (parsed === null || parsed.answerId !== key) return null;
      items.set(key, parsed);
    }
    return items;
  } catch {
    return null;
  }
}

function parseLegacyAnswersFromRoot(root: SourceInspection): LegacyQaAnswersSnapshot | null {
  if (root.status === "closed" || root.archived) return null;
  if (!root.metadataFields.has(SESSION_WORKBENCH_QA_ANSWERS_METADATA_KEY)) return null;
  const rawDoc = root.metadataFields.get(SESSION_WORKBENCH_QA_ANSWERS_METADATA_KEY);
  const fields = snapshotStrictFields(rawDoc, LEGACY_DOC_KEYS);
  if (fields === null) return null;
  if (!hasOnlyWhitelistedFields(fields, ["version", "agentId", "seq", "order", "items"])) return null;
  if (fields.get("version") !== 1) return null;
  const agentId = fields.get("agentId");
  if (typeof agentId !== "string" || agentId.length < 1 || agentId.length > 256 || !QA_AGENT_ID_RE.test(agentId)) return null;
  if (!isSafeNonNegInt(fields.get("seq"))) return null;
  const order = parseStrictArrayElements(fields.get("order"), 500, (id) => typeof id === "string" && ANSWER_ID_RE.test(id) ? id : null);
  if (order === null) return null;
  const items = parseLegacyItemsRecord(fields.get("items"));
  if (items === null) return null;
  const seen = new Set<string>();
  for (const id of order) {
    if (seen.has(id)) return null;
    seen.add(id);
    if (!items.has(id)) return null;
  }
  if (order.length !== items.size) return null;
  for (const key of items.keys()) if (!seen.has(key)) return null;
  if (agentId !== root.id) return null;
  let unreadCount = 0;
  for (const item of items.values()) if (item.read === false) unreadCount += 1;
  return Object.freeze({ agentId, unreadCount });
}

function readLegacyQaAnswers(complete: unknown): LegacyQaAnswersSnapshot | null {
  try {
    const root = inspectSourceRoot(complete);
    if (root === null) return null;
    return parseLegacyAnswersFromRoot(root);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Live review evaluation + compact wire summary
// ---------------------------------------------------------------------------
function statusFromCounts(pendingCount: number, unreadCount: number, earliestExpiresAt: number | null): WorkbenchReviewStatus {
  const actionableCount = pendingCount + unreadCount;
  if (actionableCount === 0) return EMPTY_WORKBENCH_REVIEW_STATUS;
  return Object.freeze({ actionable: true, pendingCount, unreadCount, actionableCount, earliestExpiresAt });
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

function parseSummaryItem(raw: unknown): WorkbenchReviewItem | null {
  const fields = snapshotStrictFields(raw, SUMMARY_ITEM_KEYS);
  if (fields === null) return null;
  if (!hasOnlyWhitelistedFields(fields, ["unreadAssistant", "awaitingExpiresAt"])) return null;
  const unread = fields.get("unreadAssistant");
  if (typeof unread !== "boolean") return null;
  const awaiting = fields.get("awaitingExpiresAt");
  if (awaiting !== null && !isSafeNonNegInt(awaiting)) return null;
  return Object.freeze({ unreadAssistant: unread, awaitingExpiresAt: awaiting as number | null });
}

/** Strict boundary parser for the compact light-wire summary. Malformed → null. */
export function parseWorkbenchReviewSummary(raw: unknown): WorkbenchReviewSummary | null {
  try {
    const fields = snapshotStrictFields(raw, SUMMARY_KEYS);
    if (fields === null) return null;
    if (!fields.has("source") || !fields.has("items")) return null;
    const source = fields.get("source");
    if (source !== "qa-v1" && source !== "legacy") return null;
    // QA v1 is bounded by the cross-repo review contract (<=40). Legacy answers/choices
    // may legitimately exceed 40; keep them intact up to the legacy bound so light and
    // complete paths report identical actionable counts.
    const maxItems = source === "qa-v1" ? MAX_WORKBENCH_REVIEW_ITEMS : MAX_LEGACY_WORKBENCH_REVIEW_ITEMS;
    const items = parseStrictArrayElements(fields.get("items"), maxItems, parseSummaryItem);
    if (items === null) return null;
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
 * absent → legacy choices + legacy answers. Any accessor/malformed/foreign
 * owner fails closed and never falls back from new to legacy.
 */
export function workbenchReviewStatus(complete: unknown, now: number): WorkbenchReviewStatus {
  try {
    if (!isFiniteNow(now)) return EMPTY_WORKBENCH_REVIEW_STATUS;
    // Hot path: descriptor validation here; prototype cleanliness is enforced
    // below whenever any review/legacy authority key is actually present (the
    // strict doc parser checks again). A metadata object with no relevant key
    // can never promote, so it avoids repeated prototype scans in timer loops.
    const root = inspectSourceRoot(complete, false);
    if (root === null || root.status === "closed" || root.archived) return EMPTY_WORKBENCH_REVIEW_STATUS;
    if (root.metadataFields.has(SESSION_WORKBENCH_QA_METADATA_KEY)) {
      const doc = parseQaV1Doc(root.metadataFields.get(SESSION_WORKBENCH_QA_METADATA_KEY));
      if (doc === null || doc.agentId !== root.id || doc.archivedAt !== null) return EMPTY_WORKBENCH_REVIEW_STATUS;
      return evaluateWorkbenchReviewItems(doc.review.items, now);
    }
    const hasLegacyChoices = root.metadataFields.has(LEGACY_CHOICES_METADATA_KEY);
    const hasLegacyAnswers = root.metadataFields.has(SESSION_WORKBENCH_QA_ANSWERS_METADATA_KEY);
    if (!hasLegacyChoices && !hasLegacyAnswers) return EMPTY_WORKBENCH_REVIEW_STATUS;
    if (!prototypesUnpolluted()) return EMPTY_WORKBENCH_REVIEW_STATUS;
    // Legacy fallback only when the new key is completely absent. Root + metadata
    // were already verified plain/data/enumerable with clean prototypes and no getter ran.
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
    const answers = parseLegacyAnswersFromRoot(root);
    if (answers !== null && answers.agentId === root.id) unreadCount = answers.unreadCount;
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
 * key (value irrelevant: explicit null/undefined counts as present). Descriptor
 * only: an accessor on the key is still "declared" and suppresses legacy without
 * ever being executed.
 */
export function hasOwnWorkbenchQaMetadataKey(source: unknown): boolean {
  try {
    const root = inspectSourceRoot(source);
    return root !== null && root.metadataFields.has(SESSION_WORKBENCH_QA_METADATA_KEY);
  } catch {
    return false;
  }
}

/**
 * Legacy R140 choices fallback is allowed only for a descriptor-clean plain
 * source whose metadata container has no accessors/Symbols/non-enumerables and
 * whose own new QA key is absent. Corrupt sources never leak a legacy wire.
 */
export function canUseLegacyWorkbenchFallback(source: unknown): boolean {
  try {
    const root = inspectSourceRoot(source);
    if (root === null) return false;
    if (root.status === "closed" || root.archived) return false;
    return !root.metadataFields.has(SESSION_WORKBENCH_QA_METADATA_KEY);
  } catch {
    return false;
  }
}

/**
 * True only when the snapshot root and its metadata container are plain,
 * descriptor-clean enumerable data objects with unpolluted prototypes. Lets
 * sibling metadata projections (e.g. goal activity at encode time) read the
 * metadata value without ever touching an accessor/Proxy trap.
 */
export function isWorkbenchSourceMetadataSafe(source: unknown): boolean {
  try {
    return inspectSourceRoot(source) !== null;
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
 * invalid/foreign/accessor → null (fail closed, no legacy, zero getter runs).
 * New key absent → compact legacy projection (<=512 items) when evaluable.
 */
export function summarizeWorkbenchReview(source: unknown): WorkbenchReviewSummary | null {
  try {
    const root = inspectSourceRoot(source);
    if (root === null || root.status === "closed" || root.archived) return null;
    if (root.metadataFields.has(SESSION_WORKBENCH_QA_METADATA_KEY)) {
      const doc = parseQaV1Doc(root.metadataFields.get(SESSION_WORKBENCH_QA_METADATA_KEY));
      if (doc === null || doc.agentId !== root.id) return null;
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
    const answers = parseLegacyAnswersFromRoot(root);
    if (answers !== null && answers.agentId === root.id) {
      for (let index = 0; index < answers.unreadCount; index += 1) {
        items.push({ unreadAssistant: true, awaitingExpiresAt: null });
      }
    }
    if (items.length === 0 || items.length > MAX_LEGACY_WORKBENCH_REVIEW_ITEMS) return null;
    return freezeSummary("legacy", items);
  } catch {
    return null;
  }
}
