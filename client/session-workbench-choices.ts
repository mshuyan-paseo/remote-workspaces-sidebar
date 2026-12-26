/**
 * R140 r2+r3 — strict mirror of the stored session-workbench v0.7.4 choices
 * contract (`shared/choices.ts` + zod@4.6.7). Lives under client/ and is
 * bundled into browser / React Native: ZERO imports, in particular no static
 * `node:util` or any other Node builtin.
 *
 * R3 alignment contract:
 *   - ALL JS Proxies (documents, metadata, cards container, cards, groups,
 *     items, actions, submissions, resolved objects, arrays and the outer
 *     snapshot) are rejected fail-closed BEFORE any trap is touched whenever
 *     the optional Node `process.getBuiltinModule("node:util").types.isProxy`
 *     detector is available.
 *   - Ordinary non-Proxy strict objects mirror Zod 4.6.7 `$ZodObjectJIT`:
 *     fields are read once in `choices.ts` declaration order via `obj[key]`;
 *     required and optional fields then evaluate `key in obj` (presence) after
 *     the read. Nonoptional fields reject when `!(key in obj)`; optional
 *     fields absent from `obj` take the missing path and never trust a forged
 *     returned value; defaulted fields (`mode`, `allowNote`) use Zod default
 *     semantics (get once; undefined -> default). Unknown keys are checked
 *     with `for...in` only after every declared field and nested value was
 *     read, catching inherited unknown keys, Object.prototype pollution and
 *     getters that inject unknown keys while being read.
 *   - Ordinary non-Proxy arrays mirror real Zod `$ZodArray` live loop timing:
 *     entry reads the current `.length` and immediately rejects when it
 *     exceeds maxItems without reading any element; the loop re-reads the
 *     live `.length` on every condition and reads `value[i]` live, recursively
 *     validating that element immediately. The maxItems hard guard stops
 *     unbounded self-growing getters. Validation results are frozen snapshots;
 *     later pending/summary/timer logic never rereads the live input.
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
 * fall back to the explicit get-then-`in` presence semantics below.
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
 * Zod `$ZodObjectJIT` field access for a NON-default field: one live get,
 * then `key in input` (presence). Returns null for a nonoptional field that is
 * absent; optional callers inspect `.present` and treat absent as missing
 * without trusting a forged returned value.
 */
interface PresentField {
  readonly present: true;
  readonly value: unknown;
}
interface OptionalField {
  readonly present: boolean;
  readonly value: unknown;
}
function readRequiredField(input: Record<string, unknown>, key: string): PresentField | null {
  const value = input[key];
  if (!(key in input)) return null;
  return { present: true, value };
}
function readOptionalField(input: Record<string, unknown>, key: string): OptionalField {
  const value = input[key];
  const present = key in input;
  if (!present) return { present: false, value: undefined };
  return { present: true, value };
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
// --- order with Zod get-then-presence semantics, validated immediately, stored
// --- in immutable snapshots; unknown-key for...in runs only after every
// --- declared field and nested value has been read. Every entry rejects Proxy
// --- before touching any trap.

function parseChoiceGroup(raw: unknown): ChoicesGroupSnapshot | null {
  if (isProxyValue(raw)) return null;
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  // choiceGroupSchema: id, label (both nonoptional)
  const idField = readRequiredField(input, "id");
  if (idField === null) return null;
  const id = idField.value;
  if (typeof id !== "string" || !CHOICES_ID_RE.test(id)) return null;
  const labelField = readRequiredField(input, "label");
  if (labelField === null) return null;
  const label = trimmedBoundedCodePoints(labelField.value, 1, 80);
  if (label === null) return null;
  if (!hasOnlyEnumerableKnownKeys(input, CHOICES_GROUP_KEYS)) return null;
  return Object.freeze({ id, label });
}

function parseChoiceItem(raw: unknown): ChoicesItemSnapshot | null {
  if (isProxyValue(raw)) return null;
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  // choiceItemSchema: id, label, description, recommended, detail, groupId, defaultChecked
  const idField = readRequiredField(input, "id");
  if (idField === null) return null;
  const id = idField.value;
  if (typeof id !== "string" || !CHOICES_ID_RE.test(id)) return null;
  const labelField = readRequiredField(input, "label");
  if (labelField === null) return null;
  const label = trimmedBoundedCodePoints(labelField.value, 1, 160);
  if (label === null) return null;
  const descriptionField = readOptionalField(input, "description");
  let description: string | undefined;
  if (descriptionField.present && descriptionField.value !== undefined) {
    const parsed = trimmedBoundedCodePoints(descriptionField.value, 0, 300);
    if (parsed === null) return null;
    description = parsed;
  }
  const recommendedField = readOptionalField(input, "recommended");
  let recommended: boolean | undefined;
  if (recommendedField.present && recommendedField.value !== undefined) {
    if (typeof recommendedField.value !== "boolean") return null;
    recommended = recommendedField.value;
  }
  const detailField = readOptionalField(input, "detail");
  let detail: string | undefined;
  if (detailField.present && detailField.value !== undefined) {
    const parsed = trimmedBoundedCodePoints(detailField.value, 0, 600);
    if (parsed === null) return null;
    detail = parsed;
  }
  const groupIdField = readOptionalField(input, "groupId");
  let groupId: string | undefined;
  if (groupIdField.present && groupIdField.value !== undefined) {
    if (typeof groupIdField.value !== "string" || !CHOICES_ID_RE.test(groupIdField.value)) return null;
    groupId = groupIdField.value;
  }
  const defaultCheckedField = readOptionalField(input, "defaultChecked");
  let defaultChecked: boolean | undefined;
  if (defaultCheckedField.present && defaultCheckedField.value !== undefined) {
    if (typeof defaultCheckedField.value !== "boolean") return null;
    defaultChecked = defaultCheckedField.value;
  }
  if (!hasOnlyEnumerableKnownKeys(input, CHOICES_ITEM_KEYS)) return null;
  return Object.freeze({ id, label, description, recommended, detail, groupId, defaultChecked });
}

function parseChoiceAction(raw: unknown): ChoicesActionSnapshot | null {
  if (isProxyValue(raw)) return null;
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  // choiceActionSchema: id, label, kind, submitsSelections
  const idField = readRequiredField(input, "id");
  if (idField === null) return null;
  const id = idField.value;
  if (typeof id !== "string" || !CHOICES_ACTION_ID_RE.test(id)) return null;
  const labelField = readRequiredField(input, "label");
  if (labelField === null) return null;
  const label = trimmedBoundedCodePoints(labelField.value, 1, 40);
  if (label === null) return null;
  const kindField = readOptionalField(input, "kind");
  let kind: string | undefined;
  if (kindField.present && kindField.value !== undefined) {
    if (typeof kindField.value !== "string" || !CHOICES_ACTION_KINDS.has(kindField.value)) return null;
    kind = kindField.value;
  }
  const submitsField = readOptionalField(input, "submitsSelections");
  let submitsSelections: boolean | undefined;
  if (submitsField.present && submitsField.value !== undefined) {
    if (typeof submitsField.value !== "boolean") return null;
    submitsSelections = submitsField.value;
  }
  if (!hasOnlyEnumerableKnownKeys(input, CHOICES_ACTION_KEYS)) return null;
  return Object.freeze({ id, label, kind, submitsSelections });
}

function parseChoiceSubmission(raw: unknown): ChoicesSubmissionSnapshot | null {
  if (isProxyValue(raw)) return null;
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  // choiceSubmissionSchema: action, selectedIds, note, messageId, submittedAt, sendFailed, delivery
  const actionField = readRequiredField(input, "action");
  if (actionField === null) return null;
  const action = boundedCodePoints(actionField.value, 1, 32);
  if (action === null) return null;
  const selectedField = readRequiredField(input, "selectedIds");
  if (selectedField === null) return null;
  const selectedIds = validateArrayElements(selectedField.value, 50, 0, (rawId) => boundedCodePoints(rawId, 1, 32));
  if (selectedIds === null) return null;
  const noteField = readOptionalField(input, "note");
  let note: string | undefined;
  if (noteField.present && noteField.value !== undefined) {
    const parsed = boundedCodePoints(noteField.value, 1, 4000);
    if (parsed === null) return null;
    note = parsed;
  }
  const messageField = readRequiredField(input, "messageId");
  if (messageField === null) return null;
  const messageId = boundedCodePoints(messageField.value, 1, 256);
  if (messageId === null) return null;
  const submittedField = readRequiredField(input, "submittedAt");
  if (submittedField === null) return null;
  if (!isChoicesInt(submittedField.value, 0)) return null;
  const submittedAt = submittedField.value;
  const failedField = readRequiredField(input, "sendFailed");
  if (failedField === null) return null;
  if (typeof failedField.value !== "boolean") return null;
  const sendFailed = failedField.value;
  const deliveryField = readOptionalField(input, "delivery");
  let delivery: string | undefined;
  if (deliveryField.present && deliveryField.value !== undefined) {
    if (typeof deliveryField.value !== "string" || !CHOICES_DELIVERY_STATES.has(deliveryField.value)) return null;
    delivery = deliveryField.value;
  }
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
  // choiceResolvedSchema: at, reason, note
  const atField = readRequiredField(input, "at");
  if (atField === null) return null;
  if (!isChoicesInt(atField.value, 0)) return null;
  const at = atField.value;
  const reasonField = readRequiredField(input, "reason");
  if (reasonField === null) return null;
  if (typeof reasonField.value !== "string" || !CHOICES_RESOLVE_REASONS.has(reasonField.value)) return null;
  const reason = reasonField.value;
  const noteField = readOptionalField(input, "note");
  let note: string | undefined;
  if (noteField.present && noteField.value !== undefined) {
    const parsed = boundedCodePoints(noteField.value, 1, 300);
    if (parsed === null) return null;
    note = parsed;
  }
  if (!hasOnlyEnumerableKnownKeys(input, CHOICES_RESOLVED_KEYS)) return null;
  return Object.freeze({ at, reason, note });
}

function parseStoredChoiceCard(raw: unknown): StoredChoiceCardSnapshot | null {
  if (isProxyValue(raw)) return null;
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  // storedChoiceCardSchema declaration order:
  // cardId, inputKey, title, hint, detail, mode, allowNote, notePlaceholder, noteRequired,
  // groups, items, actions, createdAt, expiresAt, submission, resolved
  const cardIdField = readRequiredField(input, "cardId");
  if (cardIdField === null) return null;
  const cardId = boundedCodePoints(cardIdField.value, 1, 64);
  if (cardId === null) return null;
  const inputKeyField = readRequiredField(input, "inputKey");
  if (inputKeyField === null) return null;
  const inputKey = boundedCodePoints(inputKeyField.value, 1, 8000);
  if (inputKey === null) return null;
  const titleField = readRequiredField(input, "title");
  if (titleField === null) return null;
  const title = boundedCodePoints(titleField.value, 1, 120);
  if (title === null) return null;
  const hintField = readOptionalField(input, "hint");
  let hint: string | undefined;
  if (hintField.present && hintField.value !== undefined) {
    const parsed = boundedCodePoints(hintField.value, 0, 300);
    if (parsed === null) return null;
    hint = parsed;
  }
  const detailField = readOptionalField(input, "detail");
  let detail: string | undefined;
  if (detailField.present && detailField.value !== undefined) {
    const parsed = boundedCodePoints(detailField.value, 0, 2000);
    if (parsed === null) return null;
    detail = parsed;
  }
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
  const notePlaceholderField = readOptionalField(input, "notePlaceholder");
  let notePlaceholder: string | undefined;
  if (notePlaceholderField.present && notePlaceholderField.value !== undefined) {
    const parsed = boundedCodePoints(notePlaceholderField.value, 0, 200);
    if (parsed === null) return null;
    notePlaceholder = parsed;
  }
  const noteRequiredField = readOptionalField(input, "noteRequired");
  let noteRequired: boolean | undefined;
  if (noteRequiredField.present && noteRequiredField.value !== undefined) {
    if (typeof noteRequiredField.value !== "boolean") return null;
    noteRequired = noteRequiredField.value;
  }
  const groupsField = readRequiredField(input, "groups");
  if (groupsField === null) return null;
  const groups = validateArrayElements(groupsField.value, 8, 0, parseChoiceGroup);
  if (groups === null) return null;
  const itemsField = readRequiredField(input, "items");
  if (itemsField === null) return null;
  const items = validateArrayElements(itemsField.value, 50, 0, parseChoiceItem);
  if (items === null) return null;
  const actionsField = readRequiredField(input, "actions");
  if (actionsField === null) return null;
  const actions = validateArrayElements(actionsField.value, 4, 1, parseChoiceAction);
  if (actions === null) return null;
  const createdField = readRequiredField(input, "createdAt");
  if (createdField === null) return null;
  if (!isChoicesInt(createdField.value, 0)) return null;
  const createdAt = createdField.value;
  const expiresField = readRequiredField(input, "expiresAt");
  if (expiresField === null) return null;
  if (!isChoicesInt(expiresField.value, 0)) return null;
  const expiresAt = expiresField.value;
  const submissionField = readRequiredField(input, "submission");
  if (submissionField === null) return null;
  let submission: ChoicesSubmissionSnapshot | null;
  if (submissionField.value === null) submission = null;
  else {
    const parsed = parseChoiceSubmission(submissionField.value);
    if (parsed === null) return null;
    submission = parsed;
  }
  const resolvedField = readOptionalField(input, "resolved");
  let resolved: ChoicesResolvedSnapshot | null = null;
  if (resolvedField.present && resolvedField.value !== undefined && resolvedField.value !== null) {
    const parsed = parseChoiceResolved(resolvedField.value);
    if (parsed === null) return null;
    resolved = parsed;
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
  const versionField = readRequiredField(input, "version");
  if (versionField === null || versionField.value !== 1) return null;
  const agentField = readRequiredField(input, "agentId");
  if (agentField === null) return null;
  const agentId = boundedCodePoints(agentField.value, 1, 256);
  if (agentId === null) return null;
  const nextSeqField = readRequiredField(input, "nextSeq");
  if (nextSeqField === null) return null;
  if (!isChoicesInt(nextSeqField.value, 1)) return null;
  const nextSeq = nextSeqField.value;
  const archivedField = readRequiredField(input, "archivedAt");
  if (archivedField === null) return null;
  if (archivedField.value !== null && !isChoicesInt(archivedField.value, 0)) return null;
  const archivedAt = archivedField.value;
  const updatedField = readRequiredField(input, "updatedAt");
  if (updatedField === null) return null;
  if (!isChoicesInt(updatedField.value, 0)) return null;
  const updatedAt = updatedField.value;
  const cardsField = readRequiredField(input, "cards");
  if (cardsField === null) return null;
  const cards = parseCardsRecord(cardsField.value);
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
