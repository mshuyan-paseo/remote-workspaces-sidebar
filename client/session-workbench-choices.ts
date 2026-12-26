/**
 * R140 r2 — strict, single-read, snapshot-producing mirror of the stored
 * session-workbench v0.7.4 choices contract (`shared/choices.ts` +
 * zod@4.6.7). This module lives under client/ and is bundled into the browser
 * / React Native client, so it has ZERO imports: in particular it never
 * statically imports `node:util` (or any other Node builtin).
 *
 * Why a snapshot parser instead of boolean validators:
 *   - Zod reads every declared strict-object field once in shape declaration
 *     order and validates the parsed value, not the live input. A stateful
 *     getter must therefore influence the result at most once.
 *   - Arrays are copied once (length read once, each index read once) into a
 *     frozen plain snapshot before element validation/consumption. Later
 *     pending/expiry/summary logic only sees immutable primitive snapshots
 *     from the single parse, never the live host object again.
 *   - Strict objects accept inherited known fields (property lookup follows
 *     the prototype chain like Zod) and then check unknown keys with
 *     `for...in` AFTER all declared fields/nested values were read, so
 *     inherited unknown keys, Object.prototype pollution and getter-injected
 *     keys all reject the whole document.
 *   - `cards` mirrors z.record(z.string(), card): plain objects only,
 *     Reflect.ownKeys + propertyIsEnumerable, enumerable symbol keys reject,
 *     non-enumerable/inherited keys are ignored and an own enumerable
 *     `__proto__` key is skipped before its value is read.
 *   - In Node, `snapshotArray` additionally rejects any Proxy array at entry
 *     through a guarded, optional `process.getBuiltinModule("node:util")`
 *     lookup (fail-closed against hostile stateful Proxies). Environments
 *     without that builtin (browser/RN) take the pure single-read frozen
 *     snapshot path; there is no static Node dependency to break bundling.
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
  if (ctor === undefined) return true;
  if (typeof ctor !== "function") return true;
  const prot = (ctor as { prototype?: unknown }).prototype;
  if (!isStrictObjectInput(prot)) return false;
  if (Object.prototype.hasOwnProperty.call(prot, "isPrototypeOf") === false) return false;
  return true;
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
 * Optional, guarded Proxy detection. Node >= 22.15 exposes
 * process.getBuiltinModule without any static import; browser/RN have no such
 * function and fall back to the equally safe single-read frozen snapshot.
 */
function isProxiedArray(value: readonly unknown[]): boolean {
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

/**
 * Fixed single-read array snapshot: .length is read exactly once (must be a
 * nonnegative safe integer <= max), each index is read exactly once into a
 * brand-new plain array, then frozen. Validation and all later consumption
 * only use this frozen copy. In Node any Proxy array is rejected before a
 * single trap (.length or index) is invoked.
 */
function snapshotArray(value: unknown, max: number): readonly unknown[] | null {
  if (!Array.isArray(value)) return null;
  if (isProxiedArray(value)) return null;
  const source = value as readonly unknown[];
  const length = source.length; // single .length read
  if (typeof length !== "number" || !Number.isSafeInteger(length) || length < 0 || length > max) return null;
  const copy: unknown[] = new Array(length);
  for (let index = 0; index < length; index += 1) {
    copy[index] = source[index]; // single read per index
  }
  return Object.freeze(copy);
}

// --- 7 strict objects: fields are read ONE at a time in choices.ts declaration
// --- order, validated immediately, stored in immutable snapshots; unknown-key
// --- for...in runs only after every declared field/nested value was read.

function parseChoiceGroup(raw: unknown): ChoicesGroupSnapshot | null {
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  // choiceGroupSchema: id, label
  const id = input.id;
  if (typeof id !== "string" || !CHOICES_ID_RE.test(id)) return null;
  const label = trimmedBoundedCodePoints(input.label, 1, 80);
  if (label === null) return null;
  if (!hasOnlyEnumerableKnownKeys(input, CHOICES_GROUP_KEYS)) return null;
  return Object.freeze({ id, label });
}

function parseChoiceItem(raw: unknown): ChoicesItemSnapshot | null {
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  // choiceItemSchema: id, label, description, recommended, detail, groupId, defaultChecked
  const id = input.id;
  if (typeof id !== "string" || !CHOICES_ID_RE.test(id)) return null;
  const label = trimmedBoundedCodePoints(input.label, 1, 160);
  if (label === null) return null;
  const descriptionRaw = input.description;
  let description: string | undefined;
  if (descriptionRaw !== undefined) {
    const parsed = trimmedBoundedCodePoints(descriptionRaw, 0, 300);
    if (parsed === null) return null;
    description = parsed;
  }
  const recommendedRaw = input.recommended;
  if (recommendedRaw !== undefined && typeof recommendedRaw !== "boolean") return null;
  const detailRaw = input.detail;
  let detail: string | undefined;
  if (detailRaw !== undefined) {
    const parsed = trimmedBoundedCodePoints(detailRaw, 0, 600);
    if (parsed === null) return null;
    detail = parsed;
  }
  const groupIdRaw = input.groupId;
  if (groupIdRaw !== undefined && (typeof groupIdRaw !== "string" || !CHOICES_ID_RE.test(groupIdRaw))) return null;
  const defaultCheckedRaw = input.defaultChecked;
  if (defaultCheckedRaw !== undefined && typeof defaultCheckedRaw !== "boolean") return null;
  if (!hasOnlyEnumerableKnownKeys(input, CHOICES_ITEM_KEYS)) return null;
  return Object.freeze({
    id,
    label,
    description,
    recommended: recommendedRaw as boolean | undefined,
    detail,
    groupId: groupIdRaw as string | undefined,
    defaultChecked: defaultCheckedRaw as boolean | undefined,
  });
}

function parseChoiceAction(raw: unknown): ChoicesActionSnapshot | null {
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  // choiceActionSchema: id, label, kind, submitsSelections
  const id = input.id;
  if (typeof id !== "string" || !CHOICES_ACTION_ID_RE.test(id)) return null;
  const label = trimmedBoundedCodePoints(input.label, 1, 40);
  if (label === null) return null;
  const kindRaw = input.kind;
  if (kindRaw !== undefined && (typeof kindRaw !== "string" || !CHOICES_ACTION_KINDS.has(kindRaw))) return null;
  const submitsRaw = input.submitsSelections;
  if (submitsRaw !== undefined && typeof submitsRaw !== "boolean") return null;
  if (!hasOnlyEnumerableKnownKeys(input, CHOICES_ACTION_KEYS)) return null;
  return Object.freeze({
    id,
    label,
    kind: kindRaw as string | undefined,
    submitsSelections: submitsRaw as boolean | undefined,
  });
}

function parseChoiceSubmission(raw: unknown): ChoicesSubmissionSnapshot | null {
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  // choiceSubmissionSchema: action, selectedIds, note, messageId, submittedAt, sendFailed, delivery
  const action = boundedCodePoints(input.action, 1, 32);
  if (action === null) return null;
  const selectedSnapshot = snapshotArray(input.selectedIds, 50);
  if (selectedSnapshot === null) return null;
  for (let index = 0; index < selectedSnapshot.length; index += 1) {
    if (boundedCodePoints(selectedSnapshot[index], 1, 32) === null) return null;
  }
  const selectedIds = selectedSnapshot as readonly string[];
  const noteRaw = input.note;
  let note: string | undefined;
  if (noteRaw !== undefined) {
    const parsed = boundedCodePoints(noteRaw, 1, 4000);
    if (parsed === null) return null;
    note = parsed;
  }
  const messageId = boundedCodePoints(input.messageId, 1, 256);
  if (messageId === null) return null;
  const submittedAt = input.submittedAt;
  if (!isChoicesInt(submittedAt, 0)) return null;
  const sendFailed = input.sendFailed;
  if (typeof sendFailed !== "boolean") return null;
  const deliveryRaw = input.delivery;
  let delivery: string | undefined;
  if (deliveryRaw !== undefined) {
    if (typeof deliveryRaw !== "string" || !CHOICES_DELIVERY_STATES.has(deliveryRaw)) return null;
    delivery = deliveryRaw;
  }
  if (!hasOnlyEnumerableKnownKeys(input, CHOICES_SUBMISSION_KEYS)) return null;
  // superRefine: explicit delivery and sendFailed must agree (reads only snapshot locals).
  if (delivery !== undefined && sendFailed !== (delivery === "failed")) return null;
  return Object.freeze({ action, selectedIds, note, messageId, submittedAt, sendFailed, delivery });
}

function parseChoiceResolved(raw: unknown): ChoicesResolvedSnapshot | null {
  // Zod object input rejects arrays even when they carry own at/reason props.
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  // choiceResolvedSchema: at, reason, note
  const at = input.at;
  if (!isChoicesInt(at, 0)) return null;
  const reason = input.reason;
  if (typeof reason !== "string" || !CHOICES_RESOLVE_REASONS.has(reason)) return null;
  const noteRaw = input.note;
  let note: string | undefined;
  if (noteRaw !== undefined) {
    const parsed = boundedCodePoints(noteRaw, 1, 300);
    if (parsed === null) return null;
    note = parsed;
  }
  if (!hasOnlyEnumerableKnownKeys(input, CHOICES_RESOLVED_KEYS)) return null;
  return Object.freeze({ at, reason, note });
}

function parseStoredChoiceCard(raw: unknown): StoredChoiceCardSnapshot | null {
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  // storedChoiceCardSchema declaration order:
  // cardId, inputKey, title, hint, detail, mode, allowNote, notePlaceholder, noteRequired,
  // groups, items, actions, createdAt, expiresAt, submission, resolved
  const cardId = boundedCodePoints(input.cardId, 1, 64);
  if (cardId === null) return null;
  const inputKey = boundedCodePoints(input.inputKey, 1, 8000);
  if (inputKey === null) return null;
  const title = boundedCodePoints(input.title, 1, 120);
  if (title === null) return null;
  const hintRaw = input.hint;
  let hint: string | undefined;
  if (hintRaw !== undefined) {
    const parsed = boundedCodePoints(hintRaw, 0, 300);
    if (parsed === null) return null;
    hint = parsed;
  }
  const detailRaw = input.detail;
  let detail: string | undefined;
  if (detailRaw !== undefined) {
    const parsed = boundedCodePoints(detailRaw, 0, 2000);
    if (parsed === null) return null;
    detail = parsed;
  }
  const modeRaw = input.mode;
  let mode: string;
  if (modeRaw === undefined) mode = "multi";
  else {
    if (typeof modeRaw !== "string" || !CHOICES_MODES.has(modeRaw)) return null;
    mode = modeRaw;
  }
  const allowNoteRaw = input.allowNote;
  let allowNote: boolean;
  if (allowNoteRaw === undefined) allowNote = false;
  else {
    if (typeof allowNoteRaw !== "boolean") return null;
    allowNote = allowNoteRaw;
  }
  const notePlaceholderRaw = input.notePlaceholder;
  let notePlaceholder: string | undefined;
  if (notePlaceholderRaw !== undefined) {
    const parsed = boundedCodePoints(notePlaceholderRaw, 0, 200);
    if (parsed === null) return null;
    notePlaceholder = parsed;
  }
  const noteRequiredRaw = input.noteRequired;
  if (noteRequiredRaw !== undefined && typeof noteRequiredRaw !== "boolean") return null;
  const groupsSnapshot = snapshotArray(input.groups, 8);
  if (groupsSnapshot === null) return null;
  const groups: ChoicesGroupSnapshot[] = [];
  for (let index = 0; index < groupsSnapshot.length; index += 1) {
    const parsed = parseChoiceGroup(groupsSnapshot[index]);
    if (parsed === null) return null;
    groups.push(parsed);
  }
  Object.freeze(groups);
  const itemsSnapshot = snapshotArray(input.items, 50);
  if (itemsSnapshot === null) return null;
  const items: ChoicesItemSnapshot[] = [];
  for (let index = 0; index < itemsSnapshot.length; index += 1) {
    const parsed = parseChoiceItem(itemsSnapshot[index]);
    if (parsed === null) return null;
    items.push(parsed);
  }
  Object.freeze(items);
  const actionsSnapshot = snapshotArray(input.actions, 4);
  if (actionsSnapshot === null || actionsSnapshot.length < 1) return null;
  const actions: ChoicesActionSnapshot[] = [];
  for (let index = 0; index < actionsSnapshot.length; index += 1) {
    const parsed = parseChoiceAction(actionsSnapshot[index]);
    if (parsed === null) return null;
    actions.push(parsed);
  }
  Object.freeze(actions);
  const createdAt = input.createdAt;
  if (!isChoicesInt(createdAt, 0)) return null;
  const expiresAt = input.expiresAt;
  if (!isChoicesInt(expiresAt, 0)) return null;
  const submissionRaw = input.submission;
  let submission: ChoicesSubmissionSnapshot | null;
  if (submissionRaw === null) submission = null;
  else {
    const parsed = parseChoiceSubmission(submissionRaw);
    if (parsed === null) return null;
    submission = parsed;
  }
  const resolvedRaw = input.resolved;
  let resolved: ChoicesResolvedSnapshot | null;
  if (resolvedRaw === undefined || resolvedRaw === null) resolved = null;
  else {
    const parsed = parseChoiceResolved(resolvedRaw);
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
    noteRequired: noteRequiredRaw as boolean | undefined,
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
  if (!isStrictObjectInput(raw)) return null;
  const input = raw;
  // choicesDocSchema declaration order: version, agentId, nextSeq, archivedAt, updatedAt, cards
  const version = input.version;
  if (version !== 1) return null;
  const agentId = boundedCodePoints(input.agentId, 1, 256);
  if (agentId === null) return null;
  const nextSeq = input.nextSeq;
  if (!isChoicesInt(nextSeq, 1)) return null;
  const archivedAt = input.archivedAt;
  if (archivedAt !== null && !isChoicesInt(archivedAt, 0)) return null;
  const updatedAt = input.updatedAt;
  if (!isChoicesInt(updatedAt, 0)) return null;
  const cards = parseCardsRecord(input.cards);
  if (cards === null) return null;
  if (!hasOnlyEnumerableKnownKeys(input, CHOICES_DOC_KEYS)) return null;
  return Object.freeze({ version: 1, agentId, nextSeq, archivedAt, updatedAt, cards });
}

/**
 * Shared single entry behind the complete-snapshot evaluator, the light wire
 * summary and the directory's single expiry timer. Returns the OPEN cards'
 * expiry timestamps taken exclusively from the immutable parse snapshot, or
 * null when the session/doc/owner is ineligible or anything in the whole
 * document fails the strict contract (fail-closed).
 */
export function readPendingChoiceExpiries(complete: unknown): number[] | null {
  try {
    if (!isStrictObjectInput(complete)) return null;
    const status = complete.status;
    if (status === "closed") return null;
    const archivedAt = complete.archivedAt;
    if (archivedAt != null) return null;
    const currentAgentId = complete.id;
    if (typeof currentAgentId !== "string" || currentAgentId.length === 0) return null;
    const metadata = complete.metadata;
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
