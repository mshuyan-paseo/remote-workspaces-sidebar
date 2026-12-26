/**
 * R140 r2+r3+r4 — strict mirror of the stored session-workbench v0.7.4
 * choices contract (`shared/choices.ts` + zod@4.6.7). Lives under client/ and
 * is bundled into browser / React Native: ZERO imports, in particular no
 * static `node:util` or any other Node builtin.
 *
 * R4 presence timing (the final alignment with `$ZodObjectJIT` /
 * `handlePropertyResult`):
 *   For every non-default strict-object field the order is
 *     ① raw = input[key] (one live get)
 *     ② fully parse/validate raw, including all nested object/array getters
 *        (nested getters may mutate/delete the parent property while parsing)
 *     ③ present = key in input (only AFTER nested parse completes)
 *   - required: invalid raw rejects; valid nested result with !present rejects
 *     the whole document.
 *   - optional: raw === undefined succeeds as optional-undefined (present or
 *     absent both default); raw !== undefined is fully parsed first, then if
 *     !present the parsed value is dropped / absent inner issues ignored as
 *     absent/default; if present invalid inner rejects and valid inner is used.
 *   - defaulted (`mode`, `allowNote`): get once, undefined -> default,
 *     non-undefined validated/used; Zod's defaulted branch never checks `in`.
 *   This preserves the r3 self-deleting-getter matrices while fixing deferred
 *   deletions performed by nested value/element getters during recursive parse.
 *
 * R3 alignment retained:
 *   - ALL JS Proxies (documents, metadata, cards container, cards, groups,
 *     items, actions, submissions, resolved objects, arrays and the outer
 *     snapshot) are rejected fail-closed BEFORE any trap is touched whenever
 *     the optional Node `process.getBuiltinModule("node:util").types.isProxy`
 *     detector is available.
 *   - Ordinary non-Proxy arrays mirror real Zod `$ZodArray` live loop timing:
 *     entry reads current `.length` and rejects over maxItems with zero element
 *     reads; every iteration re-reads live `.length` (maxItems hard guard stops
 *     unbounded self-growing getters), reads `value[i]` live and immediately
 *     recursively validates that element; minItems is checked after the loop.
 *   - Unknown keys are checked via `for...in` only after all declared fields
 *     and nested values were read (inherited unknown keys, Object.prototype
 *     pollution, getter-injected unknown keys reject).
 *   - Unicode code point lengths, plain-object record rules (`Reflect.ownKeys`
 *     + propertyIsEnumerable + __proto__ skip + enumerable-symbol reject) and
 *     all field bounds remain aligned with session-workbench v0.7.4 + zod.
 */

const CHOICES_METADATA_KEY = "session-workbench-choices";
const CHOICES_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const CHOICES_ACTION_ID_RE = /^[a-z][a-z0-9_]{0,31}$/;
const CHOICES_MODES: ReadonlySet<string> = new Set(["multi", "single", "text"]);
const CHOICES_ACTION_KINDS: ReadonlySet<string> = new Set(["primary", "secondary", "danger"]);
const CHOICES_DELIVERY_STATES: ReadonlySet<string> = new Set(["pending", "sent", "failed"]);
const CHOICES_RESOLVE_REASONS: ReadonlySet<string> = new Set(["answered_in_chat", "withdrawn", "superseded"]);
const CHOICES_DOC_KEYS: ReadonlySet<string> = new Set(["version", "agentId", "nextSeq", "archivedAt", "updatedAt", "cards"]);
const CHOICES_CARD_KEYS: ReadonlySet<string> = new Set([
  "cardId", "inputKey", "title", "hint", "detail", "mode", "allowNote", "notePlaceholder", "noteRequired",
  "groups", "items", "actions", "createdAt", "expiresAt", "submission", "resolved",
]);
const CHOICES_GROUP_KEYS: ReadonlySet<string> = new Set(["id", "label"]);
const CHOICES_ITEM_KEYS: ReadonlySet<string> = new Set([
  "id", "label", "description", "recommended", "detail", "groupId", "defaultChecked",
]);
const CHOICES_ACTION_KEYS: ReadonlySet<string> = new Set(["id", "label", "kind", "submitsSelections"]);
const CHOICES_SUBMISSION_KEYS: ReadonlySet<string> = new Set([
  "action", "selectedIds", "note", "messageId", "submittedAt", "sendFailed", "delivery",
]);
const CHOICES_RESOLVED_KEYS: ReadonlySet<string> = new Set(["at", "reason", "note"]);

interface ChoicesGroupSnapshot {
  readonly id: string;
  readonly label: string;
}
interface ChoicesItemSnapshot {
  readonly id: string;
  readonly label: string;
  readonly description: string | undefined;
  readonly recommended: boolean | undefined;
  readonly detail: string | undefined;
  readonly groupId: string | undefined;
  readonly defaultChecked: boolean | undefined;
}
interface ChoicesActionSnapshot {
  readonly id: string;
  readonly label: string;
  readonly kind: string | undefined;
  readonly submitsSelections: boolean | undefined;
}
interface ChoicesSubmissionSnapshot {
  readonly action: string;
  readonly selectedIds: readonly string[];
  readonly note: string | undefined;
  readonly messageId: string;
  readonly submittedAt: number;
  readonly sendFailed: boolean;
  readonly delivery: string | undefined;
}
interface ChoicesResolvedSnapshot {
  readonly at: number;
  readonly reason: string;
  readonly note: string | undefined;
}
interface StoredChoiceCardSnapshot {
  readonly cardId: string;
  readonly inputKey: string;
  readonly title: string;
  readonly hint: string | undefined;
  readonly detail: string | undefined;
  readonly mode: string;
  readonly allowNote: boolean;
  readonly notePlaceholder: string | undefined;
  readonly noteRequired: boolean | undefined;
  readonly groups: readonly ChoicesGroupSnapshot[];
  readonly items: readonly ChoicesItemSnapshot[];
  readonly actions: readonly ChoicesActionSnapshot[];
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly submission: ChoicesSubmissionSnapshot | null;
  readonly resolved: ChoicesResolvedSnapshot | null;
}
interface ChoicesDocSnapshot {
  readonly version: 1;
  readonly agentId: string;
  readonly nextSeq: number;
  readonly archivedAt: number | null;
  readonly updatedAt: number;
  readonly cards: readonly StoredChoiceCardSnapshot[];
}

/** Zod util.isObject: non-null object, not an Array (Date/class instances pass this gate, fields decide). */
function isStrictObjectInput(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Exact mirror of zod@4.6.7 util.isPlainObject used by z.record(). */
function isPlainObjectRecord(value: unknown): value is Record<PropertyKey, unknown> {
  if (!isStrictObjectInput(value)) return false;
  const ctor = (value as { constructor?: unknown }).constructor;
  if (isProxyValue(ctor)) return false; // never touch a Proxy constructor/prototype trap
  if (ctor === undefined) return true;
  if (typeof ctor !== "function") return true;
  const prot = (ctor as { prototype?: unknown }).prototype;
  if (isProxyValue(prot)) return false;
  if (!isStrictObjectInput(prot)) return false;
  if (Object.prototype.hasOwnProperty.call(prot, "isPrototypeOf") === false) return false;
  return true;
}

/**
 * Optional, guarded detection for ANY JS Proxy (object, function, array,
 * revoked proxy). Node >= 22.15 exposes process.getBuiltinModule without any
 * static import; util.types.isProxy is an internal-slot check and invokes no
 * get/has/ownKeys/getPrototypeOf/apply trap. Browser/RN without that builtin
 * fall back to the explicit get -> parse -> `in` semantics below.
 */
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

/** Zod 4.6.7 util.codePointLength: surrogate pairs count 1, lone surrogates count 1 each. */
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

/** z.string().min(min).max(max) on raw (untrimmed) code points; null = invalid. */
function boundedCodePoints(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const length = codePointLength(value);
  return length >= min && length <= max ? value : null;
}

/** z.string().trim().min(min).max(max): trim once, validate trimmed value by code points. */
function trimmedBoundedCodePoints(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const length = codePointLength(trimmed);
  return length >= min && length <= max ? trimmed : null;
}

/** Zod v4 z.number().int() accepts safe integers only; sign bound for positive/nonnegative. */
function isChoicesInt(value: unknown, min: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min;
}

/** for...in enumerates own + inherited enumerable string keys (symbols are not strict-object keys in Zod). */
function hasOnlyEnumerableKnownKeys(record: Record<string, unknown>, allowed: ReadonlySet<string>): boolean {
  for (const key in record) {
    if (!allowed.has(key)) return false;
  }
  return true;
}

/**
 * R4 exact `$ZodObjectJIT` / `handlePropertyResult` timing for NON-default
 * fields: ① ONE live `raw = input[key]`; ② fully parse/validate raw, including
 * all nested object/array getters (which may mutate and delete the parent
 * key); ③ ONLY THEN evaluate `key in input` for presence.
 *
 * Required field: invalid raw rejects; after valid nested parse `!present`
 * rejects the whole document.
 */
function parseRequiredField<T>(
  input: Record<string, unknown>,
  key: string,
  parse: (raw: unknown) => T | null,
): T | null {
  const raw = input[key]; // ① raw get once
  const parsed = parse(raw); // ② full validation, recursively before presence
  if (parsed === null) return null;
  if (!(key in input)) return null; // ③ required presence AFTER nested parse
  return parsed;
}

/**
 * Optional field: raw === undefined takes Zod's optional-undefined success
 * path (present true or false both normalize to missing/default). For raw
 * !== undefined the nested parser runs first even if the parent key will be
 * deleted during that parse. The final presence check then decides:
 *   - present -> parsed value used; inner issues reject (`parsed === null`);
 *   - absent -> Zod's optional-in/out branch `if (!issues || present)` ignores
 *     any inner issues and drops the parsed value, taking default/missing.
 */
function parseOptionalField<T>(
  input: Record<string, unknown>,
  key: string,
  parse: (raw: unknown) => T | null,
): T | null | undefined {
  const raw = input[key]; // ① raw get once
  if (raw === undefined) {
    void (key in input); // ③ presence after inner optional(undefined) success; both paths default
    return undefined;
  }
  const parsed = parse(raw); // ② full nested parse even if parent disappears meanwhile
  if (!(key in input)) return undefined; // ③ absent: drop parsed value / ignore inner issues
  return parsed; // present: null means inner invalid -> reject; otherwise use parsed value
}

/** Zod defaulted (`mode`, `allowNote`) branch: get once, undefined -> default, never checks presence. */
function readDefaultedField(input: Record<string, unknown>, key: string): unknown {
  return input[key];
}

/**
 * Real Zod `$ZodArray` live-loop timing for ordinary non-Proxy arrays:
 *   1. entry: reject ANY Proxy before touching length/traps;
 *   2. entry: read current `.length`; invalid/over maxItems -> reject with
 *      zero element reads;
 *   3. loop mirrors `for (let i = 0; i < value.length; i++)`: every iteration
 *      re-reads live `.length` (hard maxItems guard prevents unbounded
 *      self-growing getters), reads `value[i]` live once and immediately runs
 *      the full recursive element validator. Push of an invalid tail, sibling
 *      replacement, pop/shrink discarding an unvisited invalid tail, growth
 *      creating holes and selectedIds pushing an empty string therefore match
 *      real Zod + session-workbench; minItems is enforced after the loop.
 */
function validateArrayElements<T>(
  value: unknown,
  maxItems: number,
  minItems: number,
  parseElement: (raw: unknown) => T | null,
): readonly T[] | null {
  if (isProxyValue(value)) return null;
  if (!Array.isArray(value)) return null;
  const source = value as readonly unknown[];
  const entryLength = source.length; // entry length read
  if (typeof entryLength !== "number" || !Number.isSafeInteger(entryLength) || entryLength < 0 || entryLength > maxItems) return null;
  const parsedItems: T[] = [];
  for (let index = 0; ; index += 1) {
    const liveLength = source.length; // live loop condition read every iteration
    if (typeof liveLength !== "number" || !Number.isSafeInteger(liveLength) || liveLength < 0 || liveLength > maxItems) return null;
    if (!(index < liveLength)) break;
    const rawElement = source[index]; // live element read once
    const parsedElement = parseElement(rawElement); // immediate recursive full validation
    if (parsedElement === null) return null;
    parsedItems.push(parsedElement);
  }
  if (parsedItems.length < minItems) return null;
  return Object.freeze(parsedItems);
}

// --- 7 strict objects: fields are read ONE at a time in choices.ts declaration
// --- order with Zod get -> full parse -> presence timing, validated into
// --- immutable snapshots; unknown-key for...in runs only after every declared
// --- field and nested value has been read. Every entry rejects Proxy first.

function parseChoiceGroup(raw: unknown): ChoicesGroupSnapshot | null {
  if (isProxyValue(raw)) return null;
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  // choiceGroupSchema: id, label (both nonoptional)
  const id = parseRequiredField(input, "id", (value) =>
    typeof value === "string" && CHOICES_ID_RE.test(value) ? value : null);
  if (id === null) return null;
  const label = parseRequiredField(input, "label", (value) => trimmedBoundedCodePoints(value, 1, 80));
  if (label === null) return null;
  if (!hasOnlyEnumerableKnownKeys(input, CHOICES_GROUP_KEYS)) return null;
  return Object.freeze({ id, label });
}

function parseChoiceItem(raw: unknown): ChoicesItemSnapshot | null {
  if (isProxyValue(raw)) return null;
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  // choiceItemSchema: id, label, description, recommended, detail, groupId, defaultChecked
  const id = parseRequiredField(input, "id", (value) =>
    typeof value === "string" && CHOICES_ID_RE.test(value) ? value : null);
  if (id === null) return null;
  const label = parseRequiredField(input, "label", (value) => trimmedBoundedCodePoints(value, 1, 160));
  if (label === null) return null;
  const description = parseOptionalField(input, "description", (value) => trimmedBoundedCodePoints(value, 0, 300));
  if (description === null) return null;
  const recommended = parseOptionalField(input, "recommended", (value) => typeof value === "boolean" ? value : null);
  if (recommended === null) return null;
  const detail = parseOptionalField(input, "detail", (value) => trimmedBoundedCodePoints(value, 0, 600));
  if (detail === null) return null;
  const groupId = parseOptionalField(input, "groupId", (value) =>
    typeof value === "string" && CHOICES_ID_RE.test(value) ? value : null);
  if (groupId === null) return null;
  const defaultChecked = parseOptionalField(input, "defaultChecked", (value) => typeof value === "boolean" ? value : null);
  if (defaultChecked === null) return null;
  if (!hasOnlyEnumerableKnownKeys(input, CHOICES_ITEM_KEYS)) return null;
  return Object.freeze({ id, label, description, recommended, detail, groupId, defaultChecked });
}

function parseChoiceAction(raw: unknown): ChoicesActionSnapshot | null {
  if (isProxyValue(raw)) return null;
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  // choiceActionSchema: id, label, kind, submitsSelections
  const id = parseRequiredField(input, "id", (value) =>
    typeof value === "string" && CHOICES_ACTION_ID_RE.test(value) ? value : null);
  if (id === null) return null;
  const label = parseRequiredField(input, "label", (value) => trimmedBoundedCodePoints(value, 1, 40));
  if (label === null) return null;
  const kind = parseOptionalField(input, "kind", (value) =>
    typeof value === "string" && CHOICES_ACTION_KINDS.has(value) ? value : null);
  if (kind === null) return null;
  const submitsSelections = parseOptionalField(input, "submitsSelections", (value) => typeof value === "boolean" ? value : null);
  if (submitsSelections === null) return null;
  if (!hasOnlyEnumerableKnownKeys(input, CHOICES_ACTION_KEYS)) return null;
  return Object.freeze({ id, label, kind, submitsSelections });
}

function parseChoiceSubmission(raw: unknown): ChoicesSubmissionSnapshot | null {
  if (isProxyValue(raw)) return null;
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  // choiceSubmissionSchema: action, selectedIds, note, messageId, submittedAt, sendFailed, delivery
  const action = parseRequiredField(input, "action", (value) => boundedCodePoints(value, 1, 32));
  if (action === null) return null;
  const selectedIds = parseRequiredField(input, "selectedIds", (value) =>
    validateArrayElements(value, 50, 0, (rawId) => boundedCodePoints(rawId, 1, 32)));
  if (selectedIds === null) return null;
  const note = parseOptionalField(input, "note", (value) => boundedCodePoints(value, 1, 4000));
  if (note === null) return null;
  const messageId = parseRequiredField(input, "messageId", (value) => boundedCodePoints(value, 1, 256));
  if (messageId === null) return null;
  const submittedAt = parseRequiredField(input, "submittedAt", (value) => isChoicesInt(value, 0) ? value : null);
  if (submittedAt === null) return null;
  const sendFailed = parseRequiredField(input, "sendFailed", (value) => typeof value === "boolean" ? value : null);
  if (sendFailed === null) return null;
  const delivery = parseOptionalField(input, "delivery", (value) =>
    typeof value === "string" && CHOICES_DELIVERY_STATES.has(value) ? value : null);
  if (delivery === null) return null;
  if (!hasOnlyEnumerableKnownKeys(input, CHOICES_SUBMISSION_KEYS)) return null;
  // superRefine: explicit delivery and sendFailed must agree (snapshot locals only).
  if (delivery !== undefined && sendFailed !== (delivery === "failed")) return null;
  return Object.freeze({ action, selectedIds, note, messageId, submittedAt, sendFailed, delivery });
}

function parseChoiceResolved(raw: unknown): ChoicesResolvedSnapshot | null {
  if (isProxyValue(raw)) return null;
  // Zod object input rejects arrays even when they carry own at/reason props.
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  // choiceResolvedSchema: at, reason, note. This is the only optional parent
  // that can contain an object: Zod JIT keeps reading later fields even after
  // an earlier field produced issues (abortEarly is false). Those later
  // getters may delete the optional parent `card.resolved`; the outer
  // optional check then sees the key absent and ignores all inner issues.
  // Therefore read/validate every inner field in order without early return,
  // and report invalid only after all nested side effects had their chance.
  const rawAt = input["at"];
  const parsedAt = isChoicesInt(rawAt, 0) ? rawAt : null;
  const atPresent = "at" in input;
  const atValid = parsedAt !== null && atPresent;
  const rawReason = input["reason"];
  const parsedReason = typeof rawReason === "string" && CHOICES_RESOLVE_REASONS.has(rawReason) ? rawReason : null;
  const reasonPresent = "reason" in input;
  const reasonValid = parsedReason !== null && reasonPresent;
  const note = parseOptionalField(input, "note", (value) => boundedCodePoints(value, 1, 300));
  const knownKeysOnly = hasOnlyEnumerableKnownKeys(input, CHOICES_RESOLVED_KEYS);
  if (!atValid || !reasonValid || note === null || !knownKeysOnly) return null;
  return Object.freeze({ at: parsedAt as number, reason: parsedReason as string, note });
}

function parseStoredChoiceCard(raw: unknown): StoredChoiceCardSnapshot | null {
  if (isProxyValue(raw)) return null;
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  // storedChoiceCardSchema declaration order:
  // cardId, inputKey, title, hint, detail, mode, allowNote, notePlaceholder, noteRequired,
  // groups, items, actions, createdAt, expiresAt, submission, resolved
  const cardId = parseRequiredField(input, "cardId", (value) => boundedCodePoints(value, 1, 64));
  if (cardId === null) return null;
  const inputKey = parseRequiredField(input, "inputKey", (value) => boundedCodePoints(value, 1, 8000));
  if (inputKey === null) return null;
  const title = parseRequiredField(input, "title", (value) => boundedCodePoints(value, 1, 120));
  if (title === null) return null;
  const hint = parseOptionalField(input, "hint", (value) => boundedCodePoints(value, 0, 300));
  if (hint === null) return null;
  const detail = parseOptionalField(input, "detail", (value) => boundedCodePoints(value, 0, 2000));
  if (detail === null) return null;
  // mode/allowNote are .default(...) fields: Zod JIT reads once and applies
  // the default when the read value is undefined; it does not check presence.
  const modeRaw = readDefaultedField(input, "mode");
  let mode: string;
  if (modeRaw === undefined) mode = "multi";
  else {
    if (typeof modeRaw !== "string" || !CHOICES_MODES.has(modeRaw)) return null;
    mode = modeRaw;
  }
  const allowNoteRaw = readDefaultedField(input, "allowNote");
  let allowNote: boolean;
  if (allowNoteRaw === undefined) allowNote = false;
  else {
    if (typeof allowNoteRaw !== "boolean") return null;
    allowNote = allowNoteRaw;
  }
  const notePlaceholder = parseOptionalField(input, "notePlaceholder", (value) => boundedCodePoints(value, 0, 200));
  if (notePlaceholder === null) return null;
  const noteRequired = parseOptionalField(input, "noteRequired", (value) => typeof value === "boolean" ? value : null);
  if (noteRequired === null) return null;
  const groups = parseRequiredField(input, "groups", (value) => validateArrayElements(value, 8, 0, parseChoiceGroup));
  if (groups === null) return null;
  const items = parseRequiredField(input, "items", (value) => validateArrayElements(value, 50, 0, parseChoiceItem));
  if (items === null) return null;
  const actions = parseRequiredField(input, "actions", (value) => validateArrayElements(value, 4, 1, parseChoiceAction));
  if (actions === null) return null;
  const createdAt = parseRequiredField(input, "createdAt", (value) => isChoicesInt(value, 0) ? value : null);
  if (createdAt === null) return null;
  const expiresAt = parseRequiredField(input, "expiresAt", (value) => isChoicesInt(value, 0) ? value : null);
  if (expiresAt === null) return null;
  // Required nullable submission: raw null/invalid/valid is decided first,
  // then presence is checked AFTER parsing the valid nested submission.
  const rawSubmission = input["submission"];
  let submission: ChoicesSubmissionSnapshot | null;
  if (rawSubmission === null) submission = null;
  else {
    const parsed = parseChoiceSubmission(rawSubmission);
    if (parsed === null) return null;
    submission = parsed;
  }
  if (!("submission" in input)) return null;
  // Optional nullable resolved: raw undefined/null succeed as optional default;
  // non-null raw is fully parsed BEFORE final presence. If the parent key was
  // deleted during that nested parse, drop the parsed value/inner issues and
  // treat resolved as absent; if still present, invalid rejects and valid is used.
  const rawResolved = input["resolved"];
  let resolved: ChoicesResolvedSnapshot | null = null;
  if (rawResolved !== undefined && rawResolved !== null) {
    const parsed = parseChoiceResolved(rawResolved);
    if ("resolved" in input) {
      if (parsed === null) return null;
      resolved = parsed;
    }
  } else {
    void ("resolved" in input);
  }
  if (!hasOnlyEnumerableKnownKeys(input, CHOICES_CARD_KEYS)) return null;
  return Object.freeze({
    cardId,
    inputKey,
    title,
    hint,
    detail,
    mode,
    allowNote,
    notePlaceholder,
    noteRequired,
    groups,
    items,
    actions,
    createdAt,
    expiresAt,
    submission,
    resolved,
  });
}

/** z.record(z.string(), storedChoiceCardSchema) container + key semantics. */
function parseCardsRecord(raw: unknown): readonly StoredChoiceCardSnapshot[] | null {
  if (isProxyValue(raw)) return null;
  if (!isPlainObjectRecord(raw)) return null;
  const keys = Reflect.ownKeys(raw);
  const cards: StoredChoiceCardSnapshot[] = [];
  for (const key of keys) {
    // Zod skips an own __proto__ key BEFORE propertyIsEnumerable/value read
    // (JSON.parse can create it as a real own enumerable key).
    if (key === "__proto__") continue;
    if (!Object.prototype.propertyIsEnumerable.call(raw, key)) continue;
    // z.string() key schema rejects enumerable symbol keys as invalid_key.
    if (typeof key === "symbol") return null;
    const value = raw[key]; // property value read once
    const parsed = parseStoredChoiceCard(value);
    if (parsed === null) return null;
    cards.push(parsed);
  }
  return Object.freeze(cards);
}

function parseChoicesDoc(raw: unknown): ChoicesDocSnapshot | null {
  if (isProxyValue(raw)) return null;
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  // choicesDocSchema declaration order: version, agentId, nextSeq, archivedAt, updatedAt, cards
  const version = parseRequiredField(input, "version", (value) => value === 1 ? 1 : null);
  if (version === null) return null;
  const agentId = parseRequiredField(input, "agentId", (value) => boundedCodePoints(value, 1, 256));
  if (agentId === null) return null;
  const nextSeq = parseRequiredField(input, "nextSeq", (value) => isChoicesInt(value, 1) ? value : null);
  if (nextSeq === null) return null;
  // Required nullable archivedAt: value validation/null handling first, presence after.
  const rawArchivedAt = input["archivedAt"];
  let archivedAt: number | null;
  if (rawArchivedAt === null) archivedAt = null;
  else if (isChoicesInt(rawArchivedAt, 0)) archivedAt = rawArchivedAt;
  else return null;
  if (!("archivedAt" in input)) return null;
  const updatedAt = parseRequiredField(input, "updatedAt", (value) => isChoicesInt(value, 0) ? value : null);
  if (updatedAt === null) return null;
  // Required cards: parse every card (and nested getters) first; only then is
  // `"cards" in doc` checked, so a nested getter deleting doc.cards rejects all.
  const cards = parseRequiredField(input, "cards", (value) => parseCardsRecord(value));
  if (cards === null) return null;
  if (!hasOnlyEnumerableKnownKeys(input, CHOICES_DOC_KEYS)) return null;
  return Object.freeze({ version: 1, agentId, nextSeq, archivedAt, updatedAt, cards });
}

/**
 * Shared single entry behind the complete-snapshot evaluator, the light wire
 * summary and the directory's single expiry timer. Returns OPEN cards'
 * expiry timestamps from the frozen parse snapshot, or null when the
 * session/doc/owner is ineligible, any Proxy is detected, or the whole
 * document fails the strict contract (fail-closed).
 */
export function readPendingChoiceExpiries(complete: unknown): number[] | null {
  try {
    if (isProxyValue(complete)) return null;
    if (!isStrictObjectInput(complete)) return null;
    const status = complete.status;
    if (isProxyValue(status)) return null;
    if (status === "closed") return null;
    const archivedAt = complete.archivedAt;
    if (archivedAt != null) return null;
    const currentAgentId = complete.id;
    if (typeof currentAgentId !== "string" || currentAgentId.length === 0) return null;
    const metadata = complete.metadata;
    if (isProxyValue(metadata)) return null;
    if (!isStrictObjectInput(metadata)) return null;
    if (!Object.prototype.hasOwnProperty.call(metadata, CHOICES_METADATA_KEY)) return null;
    const rawDoc = metadata[CHOICES_METADATA_KEY]; // single metadata value read
    const doc = parseChoicesDoc(rawDoc);
    if (doc === null) return null;
    // R117 S-01 parity: the document must belong to the current top-level agent.
    if (doc.agentId !== currentAgentId) return null;
    if (doc.archivedAt !== null) return null;
    const expiries: number[] = [];
    for (const card of doc.cards) {
      if (card.submission !== null) continue;
      if (card.resolved !== null) continue;
      expiries.push(card.expiresAt);
    }
    return expiries;
  } catch {
    // Hostile getters/Proxies/revoked proxies fail closed to no pending state.
    return null;
  }
}
