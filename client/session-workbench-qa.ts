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
 * R145 canonical parity (session-workbench 166c0a3d, shared/qa-contract.ts):
 * `projectQaReview` mirrors the real oracle's envelope+review Zod rules
 * (including count arithmetic and actionable-only items) but then derives the
 * live pending/unread/earliest result from `doc.topics` at any `now` — stored
 * `review.items` never drives the result. Topic-level private full-schema
 * violations (title >48 code points, >30 active, revision beyond maxTopicSeq,
 * duplicate cardBinding ids, …) are tolerated exactly as the consumer oracle
 * does; archived docs and malformed envelopes return null. Security hardening
 * stays stricter on hostile inputs: getters/Proxy/Symbol/hidden keys fail
 * closed without executing or normalizing through user serialization hooks.
 *
 * ZERO static imports of Node builtins; Proxy detection uses the optional
 * guarded `process.getBuiltinModule("node:util")?.types?.isProxy` check.
 *
 * r3 containment (family-pc final review blockers R147-04/05/06): the validated QA doc must
 * serialize to <= 64 KiB UTF-8, measured descriptor-by-descriptor with pure
 * RFC 8259 escaping math (zero native serialization calls of any kind);
 * topic awaiting.expiresAt must be a safe non-negative integer; and more than
 * 40 potentially actionable topics fail closed at parse time so complete,
 * summary/wire and directory paths agree.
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

/**
 * R145 canonical oracle shape (`shared/qa-contract.ts#projectQaReview`).
 * Adds the generation pointer while retaining the exact same live semantics:
 * pending/unread/earliest are derived from `doc.topics` at `now`, not copied
 * from the stored review snapshot.
 */
export interface ProjectedQaReview {
  readonly actionable: boolean;
  readonly pendingCount: number;
  readonly unreadCount: number;
  readonly actionableCount: number;
  readonly earliestExpiresAt: number | null;
  readonly alertRevision: number;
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
  /** Descriptor-validated projection of every topic's live awaiting/unread fields. */
  readonly topics: readonly QaProjectionTopic[];
}
interface QaProjectionTopic {
  readonly unreadAssistant: boolean;
  readonly awaitingExpiresAt: number | null;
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
  // R145 qaReviewItemSchema.superRefine: non-actionable items are not allowed in review.items.
  if (unreadAssistant === false && awaitingExpiresAt === null) return null;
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
  // R145 qaReviewSchema: counts/items are each bounded by maxReviewItems (40).
  if (pendingCount > MAX_WORKBENCH_REVIEW_ITEMS || unreadCount > MAX_WORKBENCH_REVIEW_ITEMS || actionableCount > MAX_WORKBENCH_REVIEW_ITEMS) return null;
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
  // R145 qaReviewSchema.superRefine: exact count arithmetic + earliest null iff no pending.
  if (actionableCount !== pendingCount + unreadCount) return null;
  if (actionableCount !== items.length) return null;
  if (pendingCount === 0 && earliestExpiresAt !== null) return null;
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

/** R3 R147-04: R145 writer hard metadata budget (64 KiB UTF-8 of serialized QA doc). */
export const MAX_WORKBENCH_QA_DOC_UTF8_BYTES = 64 * 1024;

/**
 * Pure RFC 8259 string byte counter: surrounding quotes + exact JSON escaping
 * + UTF-8 code unit widths. Mirrors well-formed native JSON string encoding for every
 * JS string without calling any serialization API or reading any prototype:
 *  - `"` and `\` => 2 ASCII bytes; \b \t \n \f \r => 2 ASCII bytes;
 *  - other U+0000..U+001F => `\u00xx` 6 ASCII bytes;
 *  - printable ASCII => 1; U+0080..U+07FF => 2; other BMP => 3;
 *  - valid surrogate pair => raw 4-byte UTF-8; lone surrogate => `\udxxx` 6 ASCII bytes.
 * `/` is not escaped, U+2028/U+2029 stay raw (3 bytes), matching modern engines.
 */
function jsonStringUtf8Bytes(value: string): number {
  let bytes = 2;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code === 0x22 || code === 0x5c) bytes += 2;
    else if (code === 0x08 || code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d) bytes += 2;
    else if (code < 0x20) bytes += 6;
    else if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      if (index + 1 < value.length) {
        const next = value.charCodeAt(index + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          bytes += 4;
          index += 1;
        } else bytes += 6;
      } else bytes += 6;
    } else if (code >= 0xdc00 && code <= 0xdfff) bytes += 6;
    else bytes += 3;
  }
  return bytes;
}

/** Pure RFC 8259 byte length for an already validated JSON scalar. Zero native serialization calls. */
function jsonScalarUtf8Bytes(value: string | number | boolean | null): number | null {
  if (value === null) return 4;
  if (typeof value === "boolean") return value ? 4 : 5;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    // ECMAScript Number::toString is exactly the finite-number JSON text (including -0 -> "0"), all ASCII.
    return String(value).length;
  }
  if (typeof value === "string") return jsonStringUtf8Bytes(value);
  return null;
}

/**
 * R147-04 r3: descriptor-only, side-effect-free UTF-8 byte accounting for the
 * serialized QA document. It uses ONLY the pure RFC 8259 math above — zero
 * native serialization calls for objects/arrays/primitives — so inherited
 * prototype getters (for example non-enumerable Object/Array/String prototype
 * hooks that return "ok") are never consulted and cannot shrink the byte count.
 * Accessors/Proxy/Symbol/hidden keys/custom prototypes/functions/non-JSON
 * values fail closed without running. Stops early once the budget is exceeded,
 * so a 70 KiB padding string is cheap.
 */
function measureSafeJsonUtf8WithinLimit(raw: unknown, maxBytes: number): boolean {
  if (isProxyValue(raw)) return false;
  if (!prototypesUnpolluted()) return false;
  const budget = { bytes: 0, nodes: 0 };
  const MAX_NODES = 20000;
  const MAX_DEPTH = 16;
  const add = (bytes: number): boolean => {
    budget.bytes += bytes;
    return budget.bytes <= maxBytes;
  };
  const measure = (value: unknown, depth: number): boolean => {
    budget.nodes += 1;
    if (budget.nodes > MAX_NODES || depth > MAX_DEPTH) return false;
    if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      const bytes = jsonScalarUtf8Bytes(value);
      return bytes !== null && add(bytes);
    }
    if (typeof value !== "object") return false;
    if (isProxyValue(value)) return false;
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== ARRAY_PROTOTYPE) return false;
      const lengthDescriptor = Object.getOwnPropertyDescriptor(value, "length");
      if (!lengthDescriptor || !("value" in lengthDescriptor)) return false;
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
      if (!add(2 + Math.max(0, length - 1))) return false;
      for (let index = 0; index < length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (!descriptor || !("value" in descriptor)) return false;
        if (descriptor.get !== undefined || descriptor.set !== undefined || descriptor.enumerable !== true) return false;
        if (!measure(descriptor.value, depth + 1)) return false;
      }
      return true;
    }
    if (!isStrictPlainObject(value)) return false;
    const keys = Reflect.ownKeys(value);
    if (!add(2)) return false;
    let written = 0;
    for (const key of keys) {
      if (typeof key !== "string") return false;
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !("value" in descriptor)) return false;
      if (descriptor.get !== undefined || descriptor.set !== undefined || descriptor.enumerable !== true) return false;
      const keyBytes = jsonStringUtf8Bytes(key);
      if (keyBytes === null || !add((written > 0 ? 1 : 0) + keyBytes + 1)) return false;
      if (!measure(descriptor.value, depth + 1)) return false;
      written += 1;
    }
    return true;
  };
  try {
    return measure(raw, 0);
  } catch {
    return false;
  }
}

function parseQaV1Doc(raw: unknown): QaV1DocSnapshot | null {
  const fields = snapshotStrictFields(raw, QA_DOC_KEYS);
  if (fields === null) return null;
  if (!hasOnlyWhitelistedFields(fields, ["version", "agentId", "revision", "nextSeq", "archivedAt", "updatedAt", "review", "topics"])) return null;
  // R147-04: the complete and light paths share this parser, so the 64 KiB
  // serialized UTF-8 budget fails closed identically everywhere without ever
  // invoking native serialization on rawDoc or executing any getter.
  if (!measureSafeJsonUtf8WithinLimit(raw, MAX_WORKBENCH_QA_DOC_UTF8_BYTES)) return null;
  if (fields.get("version") !== 1) return null;
  // R145 qaAgentIdSchema: 1..256, already trimmed, ASCII identifier subset only.
  const agentId = parseQaAgentId(fields.get("agentId"));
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
  // R145 projectQaReview validates the envelope + review strictly, then derives
  // the live result from topics. Topic-level full-schema violations (title >48
  // code points, >30 active, revision above maxTopicSeq, duplicate cardId
  // bindings, …) are therefore tolerated by the consumer oracle as long as the
  // topic projection fields are well-formed JSON descriptors.
  const topics = parseQaTopicsProjection(fields.get("topics"));
  if (topics === null) return null;
  // R147-06: more than maxReviewItems (40) potentially actionable topics is
  // rejected at parse time so complete, status, summary/wire and directory all
  // fail closed consistently. The canonical 31-topic consumer vector stays valid.
  let actionableTopics = 0;
  for (const topic of topics) {
    if (topic.awaitingExpiresAt !== null || topic.unreadAssistant === true) actionableTopics += 1;
  }
  if (actionableTopics > MAX_WORKBENCH_REVIEW_ITEMS) return null;
  return Object.freeze({ version: 1, agentId, revision, nextSeq, archivedAt: archivedAt as number | null, updatedAt, review, topics });
}

function parseQaAgentId(value: unknown): string | null {
  if (typeof value !== "string" || value.length < 1 || value.length > 256) return null;
  if (value !== value.trim() || !QA_AGENT_ID_RE.test(value)) return null;
  return value;
}

const QA_TOPIC_REQUIRED_KEYS: readonly string[] = Object.freeze([
  "topicId", "seq", "title", "createdAt", "updatedAt", "settledAt", "revision", "unreadAssistant",
  "awaiting", "turnCount", "turnIds", "lastAssistantTurnId", "cardBindings",
]);
const QA_TOPIC_KEY_SET: ReadonlySet<string> = new Set(QA_TOPIC_REQUIRED_KEYS);
const QA_AWAITING_KEY_SET: ReadonlySet<string> = new Set(["cardIds", "expiresAt"]);
const QA_BINDING_KEY_SET: ReadonlySet<string> = new Set(["cardId", "callId", "turnId", "attachedAt"]);
const QA_CARD_ID_RE = /^c-[1-9]\d{0,8}$/;
const QA_MAX_AWAITING_CARDS_PER_TOPIC = 8;

/** Snapshot a strict plain object whose own keys must equal an exact allowed set (all own enumerable data). */
function snapshotExactOwnKeys(raw: unknown, allowed: ReadonlySet<string>, expectedCount: number): Map<string, unknown> | null {
  if (!isStrictPlainObject(raw)) return null;
  const keys = Reflect.ownKeys(raw);
  if (keys.length !== expectedCount) return null;
  const fields = new Map<string, unknown>();
  for (const key of keys) {
    if (typeof key !== "string" || !allowed.has(key)) return null;
    const descriptor = Object.getOwnPropertyDescriptor(raw, key);
    if (!descriptor || !("value" in descriptor)) return null;
    if (descriptor.get !== undefined || descriptor.set !== undefined || descriptor.enumerable !== true) return null;
    fields.set(key, descriptor.value);
  }
  for (const key of allowed) if (!fields.has(key)) return null;
  return fields;
}

function parseAwaitingCardIds(raw: unknown): boolean {
  // Exact pure array, dense own data indices, max 8 (R145 r2 maxAwaitingCardsPerTopic).
  const ids = snapshotStrictArray(raw, QA_MAX_AWAITING_CARDS_PER_TOPIC);
  if (ids === null || ids.length < 1) return false;
  const seen = new Set<string>();
  for (const id of ids) {
    if (typeof id !== "string" || !QA_CARD_ID_RE.test(id) || seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}

function isBindingShape(raw: unknown): boolean {
  if (!isStrictPlainObject(raw)) return false;
  const keys = Reflect.ownKeys(raw);
  if (keys.length !== QA_BINDING_KEY_SET.size) return false;
  for (const key of keys) {
    if (typeof key !== "string" || !QA_BINDING_KEY_SET.has(key)) return false;
    const descriptor = Object.getOwnPropertyDescriptor(raw, key);
    if (!descriptor || !("value" in descriptor)) return false;
    if (descriptor.get !== undefined || descriptor.set !== undefined || descriptor.enumerable !== true) return false;
  }
  return true;
}

/**
 * R145 r2 ffd733b3 strict consumer topics envelope (real
 * reviewTopicsEnvelopeIsWellFormed + hardened awaiting.cardIds/descriptors):
 * exactly the 13 qaTopicSchema keys, no private/unknown/missing key,
 * topicId===map key, awaiting null or exact {cardIds:1..8 unique c-N, expiresAt:
 * safeNonNegInt}, cardBindings array of objects with exactly the four real
 * binding keys. Every read is own-descriptor data only; zero getters/traps.
 */
function parseProjectionTopic(raw: unknown, expectedTopicId: string): QaProjectionTopic | null {
  const fields = snapshotExactOwnKeys(raw, QA_TOPIC_KEY_SET, QA_TOPIC_REQUIRED_KEYS.length);
  if (fields === null) return null;
  if (fields.get("topicId") !== expectedTopicId) return null;
  const unreadAssistant = fields.get("unreadAssistant");
  if (typeof unreadAssistant !== "boolean") return null;
  const awaiting = fields.get("awaiting");
  let awaitingExpiresAt: number | null = null;
  if (awaiting !== null) {
    const awaitingFields = snapshotExactOwnKeys(awaiting, QA_AWAITING_KEY_SET, 2);
    if (awaitingFields === null) return null;
    if (!parseAwaitingCardIds(awaitingFields.get("cardIds"))) return null;
    // R147-05: valid awaiting expiries use the same safeNonNegInt rule as the
    // wire summary parser so float/negative/unsafe values fail closed everywhere.
    const expiresAt = awaitingFields.get("expiresAt");
    if (!isSafeNonNegInt(expiresAt)) return null;
    awaitingExpiresAt = expiresAt;
  }
  const bindingsValue = fields.get("cardBindings");
  if (!Array.isArray(bindingsValue) || isProxyValue(bindingsValue)) return null;
  const bindings = snapshotStrictArray(bindingsValue, 5000);
  if (bindings === null) return null;
  for (const binding of bindings) {
    if (!isBindingShape(binding)) return null;
  }
  return Object.freeze({ unreadAssistant, awaitingExpiresAt });
}

/**
 * Descriptor-only deep validation of the entire topics JSON tree (same hardened
 * rules as before: zero getters/Proxy traps, symbols, hidden/non-enumerable
 * keys, custom prototypes or non-JSON values fail closed) followed by the same
 * live projection fields R145 `effectiveReviewOfDoc` reads per topic. R145 r2:
 * topics root must be a strict plain record (arrays rejected), map keys must
 * match qa-[1-9]\d{0,8}, and every value must pass the exact 13-key topic shape.
 */
function parseQaTopicsProjection(raw: unknown): readonly QaProjectionTopic[] | null {
  if (!validateTopicsJson(raw)) return null;
  if (Array.isArray(raw) || isProxyValue(raw) || !isStrictPlainObject(raw)) return null;
  const topics: QaProjectionTopic[] = [];
  for (const key of Reflect.ownKeys(raw)) {
    if (typeof key !== "string" || !TOPIC_ID_RE.test(key)) return null;
    const descriptor = Object.getOwnPropertyDescriptor(raw, key);
    if (!descriptor || !("value" in descriptor)) return null;
    if (descriptor.get !== undefined || descriptor.set !== undefined || descriptor.enumerable !== true) return null;
    const topic = parseProjectionTopic(descriptor.value, key);
    if (topic === null) return null;
    topics.push(topic);
  }
  return Object.freeze(topics);
}

/** R145 oracle core: derive live counts from validated topics at any `now`. */
function projectQaDocSnapshot(doc: QaV1DocSnapshot, now: number): ProjectedQaReview {
  let pendingCount = 0;
  let unreadCount = 0;
  let earliestExpiresAt: number | null = null;
  for (const topic of doc.topics) {
    const pending = topic.awaitingExpiresAt !== null && topic.awaitingExpiresAt > now;
    if (pending) {
      pendingCount += 1;
      if (earliestExpiresAt === null || topic.awaitingExpiresAt < earliestExpiresAt) earliestExpiresAt = topic.awaitingExpiresAt;
    } else if (topic.unreadAssistant === true) {
      unreadCount += 1;
    }
  }
  const actionableCount = pendingCount + unreadCount;
  return Object.freeze({
    actionable: actionableCount > 0,
    pendingCount,
    unreadCount,
    actionableCount,
    earliestExpiresAt,
    alertRevision: doc.review.alertRevision,
  });
}

/**
 * R145 canonical cross-repo oracle (`shared/qa-contract.ts#projectQaReview`,
 * session-workbench `166c0a3d0ac4beae3f9dc37399666921cb4eb440`): same params,
 * same null/fail-closed conditions, same six-field output, with descriptor-only
 * reads so hostile accessors/Proxy/Symbol/hidden keys never execute or pass.
 */
export function projectQaReview(raw: unknown, expectedAgentId: string, now: number): ProjectedQaReview | null {
  try {
    if (raw === undefined || raw === null) return null;
    if (typeof expectedAgentId !== "string" || expectedAgentId.length === 0) return null;
    if (!isFiniteNow(now)) return null;
    const doc = parseQaV1Doc(raw);
    if (doc === null || doc.agentId !== expectedAgentId || doc.archivedAt !== null) return null;
    return projectQaDocSnapshot(doc, now);
  } catch {
    return null;
  }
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
  // R145 qaReviewItemSchema: a non-actionable item (neither pending nor unread) is never valid.
  if (unread === false && awaiting === null) return null;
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
      // R145 oracle parity: derive live state from topics at `now` (stored review is envelope-validated only).
      const projected = projectQaDocSnapshot(doc, now);
      return projected.actionable
        ? Object.freeze({ actionable: true, pendingCount: projected.pendingCount, unreadCount: projected.unreadCount, actionableCount: projected.actionableCount, earliestExpiresAt: projected.earliestExpiresAt })
        : EMPTY_WORKBENCH_REVIEW_STATUS;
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
      // R145 archived semantics: projectQaReview returns null (fail-closed), not an authoritative empty review.
      if (doc.archivedAt !== null) return null;
      // R145 oracle parity: project live items from topics (writer-consistent with review, but consumer oracle ignores stored items).
      const items: WorkbenchReviewItem[] = [];
      for (const topic of doc.topics) {
        if (topic.awaitingExpiresAt !== null) {
          items.push({ unreadAssistant: topic.unreadAssistant, awaitingExpiresAt: topic.awaitingExpiresAt });
        } else if (topic.unreadAssistant === true) {
          items.push({ unreadAssistant: true, awaitingExpiresAt: null });
        }
      }
      if (items.length > MAX_WORKBENCH_REVIEW_ITEMS) return null;
      return freezeSummary("qa-v1", items);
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
