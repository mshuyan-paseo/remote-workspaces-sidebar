/**
 * R140 / 242-A2 full-audit fixes for remote-workspaces-sidebar v0.12.9.
 *
 * Covers the pure/model/directory regressions that do not need a browser:
 *   R1 strict session-workbench v0.7.4 choices document + owner contract;
 *   R2 subscription-held vs committed-baseline authority during paged retries;
 *   R4 present-tense documentation alignment (REQ-05 / CHANGELOG pointer);
 *   R5 session-workbench-goal display overlay (island parity + priorities);
 *   R7 package engines declaration + developer docs.
 *
 * Browser-only R3 (390px coarse pointer hit targets) and R6 (empty rename
 * validation) live in tests/browser/ui.test.mjs under the R140/R67 titles.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import * as official from "../client/official-agent-state.ts";
import * as sessionModel from "../client/session-model.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const KEY = "session-workbench-choices";
const GOAL_KEY = "session-workbench-goal";
const NOW = Date.parse("2026-12-24T12:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString();
const refKey = (hostId, id) => JSON.stringify([hostId, id]);
const agentRef = (hostId, id) => ({ kind: "agent", key: refKey(hostId, id), hostId, id });
const wsRef = (hostId, id) => ({ kind: "workspace", key: refKey(hostId, id), hostId, id });

// ---------------------------------------------------------------------------
// Shared strict-contract fixtures.
// ---------------------------------------------------------------------------
function storedCard(over = {}) {
  return {
    cardId: "card-1",
    inputKey: "确认发布",
    title: "确认发布",
    mode: "multi",
    allowNote: false,
    groups: [],
    items: [{ id: "yes", label: "继续" }],
    actions: [{ id: "submit", label: "提交", kind: "primary", submitsSelections: true }],
    createdAt: NOW - 60_000,
    expiresAt: NOW + 60_000,
    submission: null,
    resolved: null,
    ...over,
  };
}
function choicesDoc(agentId, over = {}) {
  return {
    version: 1,
    agentId,
    nextSeq: 2,
    archivedAt: null,
    updatedAt: NOW - 60_000,
    cards: { "card-1": storedCard() },
    ...over,
  };
}
function metadataWithChoices(docValue, extra = {}) {
  return { [KEY]: docValue, ...extra };
}
function completeAgent(id, extra = {}) {
  return {
    id,
    status: "running",
    updatedAt: iso(NOW),
    createdAt: iso(NOW - 60_000),
    waitingOn: null,
    backgroundWork: { count: 0, runningCount: 0, heartbeatCount: 0 },
    pendingPermissions: [],
    requiresAttention: false,
    attentionReason: null,
    archivedAt: null,
    background: false,
    title: id,
    metadata: metadataWithChoices(choicesDoc(id)),
    ...extra,
  };
}
function lightAgent(hostId, workspaceId, id, extra = {}) {
  return {
    ref: agentRef(hostId, id),
    hostId,
    workspace: wsRef(hostId, workspaceId),
    parentAgent: null,
    id,
    workspaceId,
    provider: "dsh",
    status: "idle",
    backgroundWork: { count: 0 },
    background: false,
    createdAt: iso(NOW - 600_000),
    updatedAt: iso(NOW - 60_000),
    lastActivityAt: iso(NOW - 60_000),
    title: id,
    cwd: "/work/example",
    model: null,
    currentModeId: null,
    thinkingOptionId: null,
    requiresAttention: false,
    attentionReason: null,
    parentAgentId: null,
    labels: {},
    metadata: {},
    ...extra,
  };
}
function rowOf(agent) {
  const group = sessionModel.encodeSessionGroup(agent);
  const row = sessionModel.decodeSessionSnapshot(group.title);
  assert.ok(row, `encoded ${agent.id} decodes`);
  return row;
}

// ---------------------------------------------------------------------------
// R1: strict session-workbench v0.7.4 choices document + owner contract.
// ---------------------------------------------------------------------------
const refId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/);
const refActionId = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/);
const refGroup = z.object({
  id: refId,
  label: z.string().trim().min(1).max(80),
}).strict();
const refItem = z.object({
  id: refId,
  label: z.string().trim().min(1).max(160),
  description: z.string().trim().max(300).optional(),
  recommended: z.boolean().optional(),
  detail: z.string().trim().max(600).optional(),
  groupId: refId.optional(),
  defaultChecked: z.boolean().optional(),
}).strict();
const refAction = z.object({
  id: refActionId,
  label: z.string().trim().min(1).max(40),
  kind: z.enum(["primary", "secondary", "danger"]).optional(),
  submitsSelections: z.boolean().optional(),
}).strict();
const refSubmission = z.object({
  action: z.string().min(1).max(32),
  selectedIds: z.array(z.string().min(1).max(32)).max(50),
  note: z.string().min(1).max(4000).optional(),
  messageId: z.string().min(1).max(256),
  submittedAt: z.number().int().nonnegative(),
  sendFailed: z.boolean(),
  delivery: z.enum(["pending", "sent", "failed"]).optional(),
}).strict().superRefine((value, ctx) => {
  if (value.delivery === undefined) return;
  if (value.sendFailed !== (value.delivery === "failed")) {
    ctx.addIssue({ code: "custom", path: ["sendFailed"], message: "delivery/sendFailed mismatch" });
  }
});
const refResolved = z.object({
  at: z.number().int().nonnegative(),
  reason: z.enum(["answered_in_chat", "withdrawn", "superseded"]),
  note: z.string().min(1).max(300).optional(),
}).strict();
const refCard = z.object({
  cardId: z.string().min(1).max(64),
  inputKey: z.string().min(1).max(8000),
  title: z.string().min(1).max(120),
  hint: z.string().max(300).optional(),
  detail: z.string().max(2000).optional(),
  mode: z.enum(["multi", "single", "text"]).default("multi"),
  allowNote: z.boolean().default(false),
  notePlaceholder: z.string().max(200).optional(),
  noteRequired: z.boolean().optional(),
  groups: z.array(refGroup).max(8),
  items: z.array(refItem).max(50),
  actions: z.array(refAction).min(1).max(4),
  createdAt: z.number().int().nonnegative(),
  expiresAt: z.number().int().nonnegative(),
  submission: refSubmission.nullable(),
  resolved: refResolved.nullable().optional(),
}).strict();
const refDoc = z.object({
  version: z.literal(1),
  agentId: z.string().min(1).max(256),
  nextSeq: z.number().int().positive(),
  archivedAt: z.number().int().nonnegative().nullable(),
  updatedAt: z.number().int().nonnegative(),
  cards: z.record(z.string(), refCard),
}).strict();
function refPending(doc) {
  const parsed = refDoc.safeParse(doc);
  if (!parsed.success || parsed.data.archivedAt !== null) return false;
  return Object.values(parsed.data.cards).some(
    (card) => card.submission === null && card.resolved == null && card.expiresAt > NOW,
  );
}
function clone(value) {
  return structuredClone(value);
}
function withCard(mutator) {
  const doc = choicesDoc("agent-1");
  mutator(doc.cards["card-1"], doc);
  return doc;
}

test("R140 R1 strict schema: every stored choices-doc field matches session-workbench v0.7.4 (Zod differential)", () => {
  const validBase = choicesDoc("agent-1");
  assert.equal(refDoc.safeParse(validBase).success, true, "oracle: valid baseline");
  const validSubmission = { action: "submit", selectedIds: ["yes"], messageId: "m-1", submittedAt: NOW, sendFailed: false };
  const mutations = [];
  const add = (name, mutate, expectedOverride) => {
    const doc = choicesDoc("agent-1");
    mutate(doc);
    mutations.push([name, doc, expectedOverride]);
  };
  const cardCase = (name, mutate, expectedOverride) => {
    const doc = withCard(mutate);
    mutations.push([name, doc, expectedOverride]);
  };

  // Document-level required/strict/int fields.
  mutations.push(["valid baseline", validBase, true]);
  add("doc archivedAt NOW -> schema valid but archived", (doc) => { doc.archivedAt = NOW; }, false);
  for (const [name, mutate] of [
    ["version 2", (doc) => { doc.version = 2; }],
    ["version '1'", (doc) => { doc.version = "1"; }],
    ["version missing", (doc) => { delete doc.version; }],
    ["agentId missing", (doc) => { delete doc.agentId; }],
    ["agentId empty", (doc) => { doc.agentId = ""; }],
    ["agentId 257 chars", (doc) => { doc.agentId = "a".repeat(257); }],
    ["agentId number", (doc) => { doc.agentId = 7; }],
    ["nextSeq 0", (doc) => { doc.nextSeq = 0; }],
    ["nextSeq negative", (doc) => { doc.nextSeq = -1; }],
    ["nextSeq float", (doc) => { doc.nextSeq = 1.5; }],
    ["nextSeq unsafe integer", (doc) => { doc.nextSeq = Number.MAX_SAFE_INTEGER + 1; }],
    ["nextSeq string", (doc) => { doc.nextSeq = "2"; }],
    ["archivedAt missing", (doc) => { delete doc.archivedAt; }],
    ["archivedAt undefined", (doc) => { doc.archivedAt = undefined; }],
    ["archivedAt string", (doc) => { doc.archivedAt = "null"; }],
    ["archivedAt negative", (doc) => { doc.archivedAt = -1; }],
    ["archivedAt float", (doc) => { doc.archivedAt = 1.5; }],
    ["updatedAt missing", (doc) => { delete doc.updatedAt; }],
    ["updatedAt negative", (doc) => { doc.updatedAt = -1; }],
    ["updatedAt float", (doc) => { doc.updatedAt = 1.5; }],
    ["updatedAt string", (doc) => { doc.updatedAt = "0"; }],
    ["updatedAt NaN", (doc) => { doc.updatedAt = Number.NaN; }],
    ["updatedAt Infinity", (doc) => { doc.updatedAt = Number.POSITIVE_INFINITY; }],
    ["cards missing", (doc) => { delete doc.cards; }],
    ["cards null", (doc) => { doc.cards = null; }],
    ["cards array", (doc) => { doc.cards = [storedCard()]; }],
    ["cards string", (doc) => { doc.cards = "x"; }],
    ["doc extra key", (doc) => { doc.extra = true; }],
    ["doc extra undefined key", (doc) => { doc.extra = undefined; }],
  ]) add(name, mutate);

  // Card-level required fields, strictness and nested schemas.
  for (const key of ["cardId", "inputKey", "title", "groups", "items", "actions", "createdAt", "expiresAt", "submission"]) {
    cardCase(`card missing ${key}`, (card) => { delete card[key]; });
  }
  for (const [name, mutate, expectedOverride] of [
    ["card null", (card) => { card = null; return card; }],
    ["card extra key", (card) => { card.extra = 1; }],
    ["cardId empty", (card) => { card.cardId = ""; }],
    ["cardId 65 chars", (card) => { card.cardId = "c".repeat(65); }],
    ["cardId number", (card) => { card.cardId = 1; }],
    ["inputKey empty", (card) => { card.inputKey = ""; }],
    ["inputKey 8001 chars", (card) => { card.inputKey = "k".repeat(8001); }],
    ["title empty", (card) => { card.title = ""; }],
    ["title 121 chars", (card) => { card.title = "t".repeat(121); }],
    ["hint empty valid", (card) => { card.hint = ""; }],
    ["hint 300 valid", (card) => { card.hint = "h".repeat(300); }],
    ["hint 301", (card) => { card.hint = "h".repeat(301); }],
    ["hint null", (card) => { card.hint = null; }],
    ["detail empty valid", (card) => { card.detail = ""; }],
    ["detail 2000 valid", (card) => { card.detail = "d".repeat(2000); }],
    ["detail 2001", (card) => { card.detail = "d".repeat(2001); }],
    ["detail null", (card) => { card.detail = null; }],
    ["mode missing defaults multi", (card) => { delete card.mode; }],
    ["mode explicit undefined default", (card) => { card.mode = undefined; }],
    ["mode single valid", (card) => { card.mode = "single"; }],
    ["mode text valid", (card) => { card.mode = "text"; }],
    ["mode other", (card) => { card.mode = "other"; }],
    ["mode null", (card) => { card.mode = null; }],
    ["allowNote missing default false", (card) => { delete card.allowNote; }],
    ["allowNote true valid", (card) => { card.allowNote = true; }],
    ["allowNote string", (card) => { card.allowNote = "true"; }],
    ["allowNote null", (card) => { card.allowNote = null; }],
    ["notePlaceholder empty valid", (card) => { card.notePlaceholder = ""; }],
    ["notePlaceholder 200 valid", (card) => { card.notePlaceholder = "p".repeat(200); }],
    ["notePlaceholder 201", (card) => { card.notePlaceholder = "p".repeat(201); }],
    ["noteRequired missing valid", (card) => { delete card.noteRequired; }],
    ["noteRequired true valid", (card) => { card.noteRequired = true; }],
    ["noteRequired number", (card) => { card.noteRequired = 1; }],
    ["groups non-array", (card) => { card.groups = {}; }],
    ["groups 8 valid", (card) => { card.groups = Array.from({ length: 8 }, (_, i) => ({ id: `g${i}`, label: `组${i}` })); }],
    ["groups 9", (card) => { card.groups = Array.from({ length: 9 }, (_, i) => ({ id: `g${i}`, label: `组${i}` })); }],
    ["group id uppercase", (card) => { card.groups = [{ id: "Bad", label: "组" }]; }],
    ["group id leading dash", (card) => { card.groups = [{ id: "-bad", label: "组" }]; }],
    ["group id 33 chars", (card) => { card.groups = [{ id: "a".repeat(33), label: "组" }]; }],
    ["group id 32 chars valid", (card) => { card.groups = [{ id: "a".repeat(32), label: "组" }]; }],
    ["group label blank", (card) => { card.groups = [{ id: "g1", label: "   " }]; }],
    ["group label padded valid", (card) => { card.groups = [{ id: "g1", label: "  组  " }]; }],
    ["group label 80 valid", (card) => { card.groups = [{ id: "g1", label: "组".repeat(80) }]; }],
    ["group label 81", (card) => { card.groups = [{ id: "g1", label: "组".repeat(81) }]; }],
    ["group extra key", (card) => { card.groups = [{ id: "g1", label: "组", extra: 1 }]; }],
    ["group null", (card) => { card.groups = [null]; }],
    ["items non-array", (card) => { card.items = {}; }],
    ["items empty schema-valid", (card) => { card.items = []; }],
    ["items 50 valid", (card) => { card.items = Array.from({ length: 50 }, (_, i) => ({ id: `i${i}`, label: `项${i}` })); }],
    ["items 51", (card) => { card.items = Array.from({ length: 51 }, (_, i) => ({ id: `i${i}`, label: `项${i}` })); }],
    ["item null", (card) => { card.items = [null]; }],
    ["item id uppercase", (card) => { card.items = [{ id: "Yes", label: "继续" }]; }],
    ["item id underscore first", (card) => { card.items = [{ id: "_yes", label: "继续" }]; }],
    ["item id 33 chars", (card) => { card.items = [{ id: "i".repeat(33), label: "继续" }]; }],
    ["item label blank", (card) => { card.items = [{ id: "yes", label: "  " }]; }],
    ["item label 160 valid", (card) => { card.items = [{ id: "yes", label: "项".repeat(160) }]; }],
    ["item label 161", (card) => { card.items = [{ id: "yes", label: "项".repeat(161) }]; }],
    ["item description padded valid", (card) => { card.items = [{ id: "yes", label: "继续", description: ` ${"d".repeat(300)} ` }]; }],
    ["item description 301", (card) => { card.items = [{ id: "yes", label: "继续", description: "d".repeat(301) }]; }],
    ["item recommended string", (card) => { card.items = [{ id: "yes", label: "继续", recommended: "true" }]; }],
    ["item detail padded valid", (card) => { card.items = [{ id: "yes", label: "继续", detail: ` ${"d".repeat(600)} ` }]; }],
    ["item detail 601", (card) => { card.items = [{ id: "yes", label: "继续", detail: "d".repeat(601) }]; }],
    ["item groupId bad", (card) => { card.items = [{ id: "yes", label: "继续", groupId: "Bad" }]; }],
    ["item groupId valid", (card) => { card.items = [{ id: "yes", label: "继续", groupId: "g1" }]; }],
    ["item defaultChecked string", (card) => { card.items = [{ id: "yes", label: "继续", defaultChecked: 1 }]; }],
    ["item extra key", (card) => { card.items = [{ id: "yes", label: "继续", extra: true }]; }],
    ["actions non-array", (card) => { card.actions = {}; }],
    ["actions empty", (card) => { card.actions = []; }],
    ["actions 4 valid", (card) => { card.actions = Array.from({ length: 4 }, (_, i) => ({ id: `a${i}`, label: `动作${i}` })); }],
    ["actions 5", (card) => { card.actions = Array.from({ length: 5 }, (_, i) => ({ id: `a${i}`, label: `动作${i}` })); }],
    ["action null", (card) => { card.actions = [null]; }],
    ["action id uppercase", (card) => { card.actions = [{ id: "Submit", label: "提交" }]; }],
    ["action id leading digit", (card) => { card.actions = [{ id: "1submit", label: "提交" }]; }],
    ["action id 33 chars", (card) => { card.actions = [{ id: "a".repeat(33), label: "提交" }]; }],
    ["action id underscore valid", (card) => { card.actions = [{ id: "a_b1", label: "提交" }]; }],
    ["action label blank", (card) => { card.actions = [{ id: "submit", label: "  " }]; }],
    ["action label 40 valid", (card) => { card.actions = [{ id: "submit", label: "动".repeat(40) }]; }],
    ["action label 41", (card) => { card.actions = [{ id: "submit", label: "动".repeat(41) }]; }],
    ["action kind secondary valid", (card) => { card.actions = [{ id: "submit", label: "提交", kind: "secondary" }]; }],
    ["action kind danger valid", (card) => { card.actions = [{ id: "submit", label: "提交", kind: "danger" }]; }],
    ["action kind other", (card) => { card.actions = [{ id: "submit", label: "提交", kind: "other" }]; }],
    ["action submitsSelections string", (card) => { card.actions = [{ id: "submit", label: "提交", submitsSelections: "true" }]; }],
    ["action extra key", (card) => { card.actions = [{ id: "submit", label: "提交", extra: 1 }]; }],
    ["createdAt missing", (card) => { delete card.createdAt; }],
    ["createdAt negative", (card) => { card.createdAt = -1; }],
    ["createdAt float", (card) => { card.createdAt = 1.5; }],
    ["createdAt zero valid", (card) => { card.createdAt = 0; }],
    ["expiresAt negative", (card) => { card.expiresAt = -1; }],
    ["expiresAt float", (card) => { card.expiresAt = NOW + 1.5; }],
    ["expiresAt string", (card) => { card.expiresAt = String(NOW + 60_000); }],
    ["expiresAt null", (card) => { card.expiresAt = null; }],
    ["expiresAt zero schema-valid but expired", (card) => { card.expiresAt = 0; }, false],
    ["expiresAt NOW schema-valid but expired", (card) => { card.expiresAt = NOW; }, false],
    ["submission object valid", (card) => { card.submission = validSubmission; }, false],
    ["submission missing required", (card) => { card.submission = {}; }],
    ["submission array", (card) => { card.submission = []; }],
    ["submission action empty", (card) => { card.submission = { ...validSubmission, action: "" }; }],
    ["submission action 33", (card) => { card.submission = { ...validSubmission, action: "a".repeat(33) }; }],
    ["submission selectedIds empty valid", (card) => { card.submission = { ...validSubmission, selectedIds: [] }; }, false],
    ["submission selectedIds 50 valid", (card) => { card.submission = { ...validSubmission, selectedIds: Array.from({ length: 50 }, (_, i) => `s${i}`) }; }, false],
    ["submission selectedIds 51", (card) => { card.submission = { ...validSubmission, selectedIds: Array.from({ length: 51 }, (_, i) => `s${i}`) }; }],
    ["submission selectedId empty", (card) => { card.submission = { ...validSubmission, selectedIds: [""] }; }],
    ["submission selectedId 33", (card) => { card.submission = { ...validSubmission, selectedIds: ["s".repeat(33)] }; }],
    ["submission note nonempty valid", (card) => { card.submission = { ...validSubmission, note: "说明" }; }, false],
    ["submission note empty", (card) => { card.submission = { ...validSubmission, note: "" }; }],
    ["submission note 4001", (card) => { card.submission = { ...validSubmission, note: "n".repeat(4001) }; }],
    ["submission missing messageId", (card) => { const s = { ...validSubmission }; delete s.messageId; card.submission = s; }],
    ["submission messageId empty", (card) => { card.submission = { ...validSubmission, messageId: "" }; }],
    ["submission messageId 257", (card) => { card.submission = { ...validSubmission, messageId: "m".repeat(257) }; }],
    ["submission submittedAt negative", (card) => { card.submission = { ...validSubmission, submittedAt: -1 }; }],
    ["submission submittedAt float", (card) => { card.submission = { ...validSubmission, submittedAt: 1.5 }; }],
    ["submission sendFailed string", (card) => { card.submission = { ...validSubmission, sendFailed: "false" }; }],
    ["submission delivery pending consistent valid", (card) => { card.submission = { ...validSubmission, delivery: "pending" }; }, false],
    ["submission delivery sent consistent valid", (card) => { card.submission = { ...validSubmission, delivery: "sent" }; }, false],
    ["submission delivery failed consistent valid", (card) => { card.submission = { ...validSubmission, sendFailed: true, delivery: "failed" }; }, false],
    ["submission delivery pending but sendFailed true", (card) => { card.submission = { ...validSubmission, sendFailed: true, delivery: "pending" }; }],
    ["submission delivery failed but sendFailed false", (card) => { card.submission = { ...validSubmission, sendFailed: false, delivery: "failed" }; }],
    ["submission delivery other", (card) => { card.submission = { ...validSubmission, delivery: "other" }; }],
    ["submission extra key", (card) => { card.submission = { ...validSubmission, extra: 1 }; }],
    ["resolved missing optional valid pending", (card) => { delete card.resolved; }, true],
    ["resolved undefined optional valid pending", (card) => { card.resolved = undefined; }, true],
    ["resolved valid withdrawn", (card) => { card.resolved = { at: NOW, reason: "withdrawn" }; }, false],
    ["resolved valid answered_in_chat", (card) => { card.resolved = { at: NOW, reason: "answered_in_chat" }; }, false],
    ["resolved valid superseded with note", (card) => { card.resolved = { at: NOW, reason: "superseded", note: "原因" }; }, false],
    ["resolved empty object", (card) => { card.resolved = {}; }],
    ["resolved reason other", (card) => { card.resolved = { at: NOW, reason: "other" }; }],
    ["resolved at negative", (card) => { card.resolved = { at: -1, reason: "withdrawn" }; }],
    ["resolved at float", (card) => { card.resolved = { at: 1.5, reason: "withdrawn" }; }],
    ["resolved note empty", (card) => { card.resolved = { at: NOW, reason: "withdrawn", note: "" }; }],
    ["resolved note 301", (card) => { card.resolved = { at: NOW, reason: "withdrawn", note: "n".repeat(301) }; }],
    ["resolved string", (card) => { card.resolved = "withdrawn"; }],
    ["resolved extra key", (card) => { card.resolved = { at: NOW, reason: "withdrawn", extra: 1 }; }],
  ]) {
    const doc = choicesDoc("agent-1");
    const source = clone(doc.cards["card-1"]);
    const mutated = mutate(source);
    doc.cards["card-1"] = mutated === undefined ? source : mutated;
    mutations.push([name, doc, expectedOverride]);
  }
  // Rebuild card cases that mutate in place/return null reliably.
  // (The loop above already covers pure return-style mutations; redo deleted-key cases explicitly.)
  for (const key of ["cardId", "inputKey", "title", "hint", "groups", "items", "actions", "createdAt", "expiresAt", "submission", "resolved"]) {
    const doc = choicesDoc("agent-1");
    delete doc.cards["card-1"][key];
    mutations.push([`card delete own key ${key}`, doc]);
  }
  // Record-level: one bad card invalidates the whole document.
  add("cards value null", (doc) => { doc.cards = { "card-1": null }; });
  add("cards value string", (doc) => { doc.cards = { "card-1": "garbage" }; });
  add("cards value array", (doc) => { doc.cards = { "card-1": [storedCard()] }; });
  add("cards mixed valid + bad array card", (doc) => { doc.cards = { good: storedCard(), bad: [storedCard()] }; });
  add("cards mixed valid + bad missing submission", (doc) => {
    const bad = storedCard();
    delete bad.submission;
    doc.cards = { good: storedCard(), bad };
  });
  add("cards mixed valid + bad unknown key", (doc) => {
    doc.cards = { good: storedCard({ expiresAt: NOW + 1000 }), bad: storedCard({ cardId: "bad", unknown: true, expiresAt: NOW + 10 }) };
  });
  add("cards key mismatch allowed by schema", (doc) => { doc.cards = { "other-key": storedCard() }; }, true);

  for (const [name, doc, override] of mutations) {
    const expected = override === undefined ? refPending(doc) : override;
    // Sanity: schema-valid overrides are consistent with the oracle.
    if (override !== undefined) {
      const schemaOk = refDoc.safeParse(doc).success;
      if (override === true) assert.equal(schemaOk, true, `oracle self-check ${name}`);
      if (override === false && name.includes("schema-valid")) assert.equal(schemaOk, true, `oracle self-check ${name}`);
    }
    const complete = completeAgent("agent-1", { metadata: metadataWithChoices(doc) });
    const actual = official.hasPendingUserChoices(complete, NOW);
    assert.equal(actual, expected, `${name}: strict full-document validation must ${expected ? "accept" : "reject"} the whole document`);
  }
});

test("R140 R1 owner isolation: choices docs from another/missing owner never promote complete rows, light wires, or arm the directory timer", async () => {
  const pending = official.hasPendingUserChoices;
  const agentId = "agent-B";
  for (const [name, doc] of [
    ["foreign owner", choicesDoc("agent-A")],
    ["missing owner key", (() => { const d = choicesDoc(agentId); delete d.agentId; return d; })()],
    ["empty owner", choicesDoc("")],
    ["owner wrong type", choicesDoc(42)],
    ["owner 257 chars", choicesDoc("a".repeat(257))],
    ["owner null", choicesDoc(null)],
  ]) {
    const complete = completeAgent(agentId, { status: "idle", metadata: metadataWithChoices(doc) });
    assert.equal(pending(complete, NOW), false, `complete: ${name} fails closed`);
    const light = lightAgent("h1", "w1", agentId, { status: "idle", metadata: metadataWithChoices(doc) });
    const row = rowOf(light);
    assert.equal(row.pendingChoices, undefined, `light: ${name} produces no pending summary`);
    const [decorated] = sessionModel.decorateSessionStates([row], new Map([[official.agentStateKey("h1", agentId), complete]]), new Set(["h1"]), NOW);
    assert.equal(sessionModel.sessionStateBucket(decorated), "done", `display: ${name} never turns orange`);
  }
  assert.equal(pending(completeAgent(agentId), NOW), true, "matching owner with strict valid pending doc still promotes");
  // A snapshot without an own string id cannot prove ownership.
  const noId = choicesDoc(agentId);
  assert.equal(pending({ ...completeAgent(agentId), id: undefined, metadata: metadataWithChoices(noId) }, NOW), false, "missing current agent id fails closed");
  assert.equal(pending({ ...completeAgent(agentId), id: "", metadata: metadataWithChoices(noId) }, NOW), false, "empty current agent id fails closed");

  // Directory timer: wrong-owner / bad-card docs never arm; fixing them re-arms the single timer.
  const clock = createClock(NOW);
  let current = [completeAgent(agentId, { metadata: metadataWithChoices(choicesDoc("agent-A")) })];
  let activeObserver = null;
  const host = {
    api: {
      agents: {
        list: async (options = {}) => {
          const entries = current.map((agent) => ({ agent, project: null }));
          const pageInfo = { hasMore: false, nextCursor: null, prevCursor: null, totalCount: entries.length };
          if (!options.subscribe) return { entries, pageInfo };
          const subscription = {
            subscribe(observer) {
              activeObserver = observer;
              observer.snapshot({ entries, pageInfo });
              return () => { if (activeObserver === observer) activeObserver = null; };
            },
            release: async () => { activeObserver = null; },
          };
          return { entries, pageInfo, subscription };
        },
      },
    },
  };
  const directory = new official.OfficialAgentStateDirectory({ getClient: () => host.api, scheduler: clock.scheduler, now: clock.now });
  directory.setOnlineHosts(["h1"]);
  await flush();
  assert.equal(directory.states.size, 1);
  assert.deepEqual(clock.pendingDelays(), [], "wrong-owner document never arms the expiry timer");
  const push = (agent) => activeObserver?.update({ type: "agent_update", payload: { kind: "upsert", agent } });

  push(completeAgent(agentId, { updatedAt: iso(NOW + 10), metadata: metadataWithChoices(choicesDoc(agentId)) }));
  assert.deepEqual(clock.pendingDelays(), [60_000], "valid owned pending doc arms its earliest expiry");
  push(completeAgent(agentId, {
    updatedAt: iso(NOW + 20),
    metadata: metadataWithChoices(choicesDoc(agentId, { cards: { good: storedCard({ expiresAt: NOW + 50_000 }), bad: storedCard({ cardId: "bad", expiresAt: NOW + 1000, bogus: true }) } })),
  }));
  assert.deepEqual(clock.pendingDelays(), [], "one bad card rejects the whole document and cancels its timer");
  push(completeAgent(agentId, {
    updatedAt: iso(NOW + 30),
    metadata: metadataWithChoices(choicesDoc(agentId, { cards: { a: storedCard({ cardId: "a", expiresAt: NOW + 7000 }), b: storedCard({ cardId: "b", expiresAt: NOW + 3000 }) } })),
  }));
  assert.deepEqual(clock.pendingDelays(), [3000], "repaired document recomputes earliest expiry across valid cards");
  directory.dispose();
  assert.equal(clock.pendingCount(), 0);
});

// ---------------------------------------------------------------------------
// R2: subscription-held vs committed-baseline authority (paged backoff retry).
// ---------------------------------------------------------------------------
function createClock(start) {
  let now = start;
  let seq = 0;
  const tasks = new Map();
  return {
    now: () => now,
    advance(ms) { now += ms; },
    scheduler: {
      setTimeout(callback, delayMs) {
        seq += 1;
        tasks.set(seq, { callback, delayMs });
        return seq;
      },
      clearTimeout(handle) { tasks.delete(handle); },
    },
    pendingDelays() { return [...tasks.values()].map((task) => task.delayMs); },
    pendingCount() { return tasks.size; },
    async runNext() {
      const next = tasks.entries().next().value;
      if (!next) throw new Error("no pending timer");
      const [id, task] = next;
      tasks.delete(id);
      await task.callback();
      await flush();
      return task.delayMs;
    },
  };
}
async function flush() {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  await Promise.resolve();
}

function createPagedHost(serverId, initialAgents, pageLimit) {
  let current = initialAgents.map((agent) => ({ ...agent }));
  let observer = null;
  let released = 0;
  let plainHook = null;
  const calls = [];
  const host = {
    serverId,
    calls,
    get released() { return released; },
    get activeObserver() { return observer; },
    setAgents(agents) { current = agents.map((agent) => ({ ...agent })); },
    setPlainHook(hook) { plainHook = hook; },
    failActive() { observer?.error?.(new Error("complete directory degraded")); },
    pushUpsert(agent) { observer?.update({ type: "agent_update", payload: { kind: "upsert", agent, subscriptionId: "sub" } }); },
    buildPlainResponse(options) {
      const limit = options.page?.limit ?? 200;
      const offset = Number(options.page?.cursor ?? 0);
      const slice = current.slice(offset, offset + limit);
      const nextOffset = offset + slice.length;
      const entries = slice.map((agent) => ({ agent, project: null }));
      return {
        entries,
        pageInfo: {
          hasMore: nextOffset < current.length,
          nextCursor: nextOffset < current.length ? String(nextOffset) : null,
          prevCursor: offset > 0 ? String(offset) : null,
          totalCount: current.length,
        },
      };
    },
    api: {
      agents: {
        list: async (options = {}) => {
          calls.push(options);
          const response = host.buildPlainResponse(options);
          if (!options.subscribe) {
            if (plainHook) {
              const hooked = plainHook(options, response);
              if (hooked) return hooked;
            }
            return response;
          }
          const entries = response.entries;
          const pageInfo = response.pageInfo;
          const subscription = {
            subscriptionId: "sub",
            subscribe(next) {
              observer = next;
              next.snapshot({ requestId: "snap", subscriptionId: "sub", entries, pageInfo });
              return () => { if (observer === next) observer = null; };
            },
            release: async () => {
              released += 1;
              observer = null;
            },
          };
          return { requestId: "snap", subscriptionId: "sub", entries, pageInfo, subscription };
        },
      },
    },
  };
  return host;
}

test("R140 R2 authority: a paged backoff retry is a held subscription but not authoritative until every page commits; newer light state wins in the window", async () => {
  const now = NOW;
  const oldCompleteX = completeAgent("x", {
    status: "running",
    updatedAt: iso(now),
    metadata: metadataWithChoices(choicesDoc("x")),
  });
  const others = [completeAgent("o1", { status: "running", updatedAt: iso(now), metadata: {} }), completeAgent("o2", { status: "running", updatedAt: iso(now), metadata: {} })];
  const host = createPagedHost("h1", [oldCompleteX, ...others], 2);
  const clock = createClock(now);
  const directory = new official.OfficialAgentStateDirectory({ getClient: () => host.api, pageLimit: 2, scheduler: clock.scheduler, now: clock.now });
  directory.setOnlineHosts(["h1"]);
  await flush();
  assert.equal(directory.isHostLive("h1"), true, "initial full baseline committed");
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([rowOf(lightAgent("h1", "w1", "x", { status: "running" }))], directory.states, directory.liveHostIds, now)[0]), "needs_input", "baseline pending choices -> orange while live");

  // Subscription error: invalid authority, old complete snapshot retained for fallback.
  host.failActive();
  await flush();
  assert.equal(directory.isHostLive("h1"), false);
  assert.equal(directory.hasSubscription("h1"), false);
  assert.ok(clock.pendingDelays().includes(1000), "retry armed on the first backoff step");
  const submitted = { action: "submit", selectedIds: ["yes"], messageId: "m-1", submittedAt: now + 10_000, sendFailed: true };
  const lightSubmittedAgent = lightAgent("h1", "w1", "x", {
    status: "running",
    updatedAt: iso(now + 10_000),
    lastActivityAt: iso(now + 10_000),
    metadata: metadataWithChoices(choicesDoc("x", { cards: { "card-1": storedCard({ submission: submitted }) } })),
  });
  const lightRow = rowOf(lightSubmittedAgent);
  const decorate = () => sessionModel.decorateSessionStates([lightRow], directory.states, directory.liveHostIds, now + 10_000)[0];
  directory.setLightStates(new Map([[official.agentStateKey("h1", "x"), { updatedAt: lightRow.updatedAt, pendingChoices: lightRow.pendingChoices }]]));
  assert.deepEqual(clock.pendingDelays(), [1000], "newer light submission drops the stale complete pending expiry; only the retry timer remains");
  assert.equal(sessionModel.sessionStateBucket(decorate()), "running", "degraded window uses newer light submission: orange clears");
  assert.equal(directory.states.get(official.agentStateKey("h1", "x")).metadata[KEY].cards["card-1"].submission, null, "retained complete baseline is still the stale pending snapshot");

  // Retry: first page returns, cursor page is held. The fresh subscription is held, but no complete baseline is committed yet.
  const pendingPages = [];
  host.setAgents([
    completeAgent("x", { status: "idle", updatedAt: iso(now + 20_000), metadata: metadataWithChoices(choicesDoc("x", { cards: { "card-1": storedCard({ submission: { ...submitted, submittedAt: now + 20_000, sendFailed: false, delivery: "sent" } }) } })) }),
    completeAgent("o1", { status: "running", updatedAt: iso(now + 20_000), metadata: {} }),
    completeAgent("o2", { status: "running", updatedAt: iso(now + 20_000), metadata: {} }),
    completeAgent("n1", { status: "running", updatedAt: iso(now + 20_000), metadata: {} }),
  ]);
  host.setPlainHook((options, response) => new Promise((resolve) => { pendingPages.push({ cursor: options.page?.cursor, response, resolve }); }));
  await clock.runNext();
  await flush();
  assert.equal(pendingPages.length, 1, "retry started multi-page staged pagination");
  assert.equal(host.calls.filter((call) => call.subscribe).length, 2, "fresh subscription acquired on retry");
  assert.equal(directory.hasSubscription("h1"), true, "subscription is held during paging");
  assert.equal(directory.isHostLive("h1"), false, "first page alone is not an authoritative baseline");
  assert.equal(directory.liveHostIds.has("h1"), false, "liveHostIds exposes only committed authoritative hosts");
  assert.equal(sessionModel.sessionStateBucket(decorate()), "running", "partial retry page cannot revive the stale orange; newer light state still wins");
  assert.equal(directory.states.has(official.agentStateKey("h1", "n1")), false, "staged later-page row not published");
  assert.equal(directory.states.get(official.agentStateKey("h1", "x")).status, "running", "old committed baseline remains untouched until commit");

  pendingPages[0].resolve(pendingPages[0].response);
  await flush();
  assert.equal(pendingPages.length >= 1, true);
  // 4 agents with limit 2: snapshot first page + cursor "2" -> second page returns o2,n1 with hasMore false; commit now.
  assert.equal(directory.isHostLive("h1"), true, "full pagination committed -> authority restored");
  assert.equal(directory.liveHostIds.has("h1"), true);
  assert.equal(directory.hasSubscription("h1"), true);
  assert.equal(directory.states.get(official.agentStateKey("h1", "x")).status, "idle", "new complete baseline replaced old");
  assert.equal(sessionModel.sessionStateBucket(decorate()), "done", "committed authoritative baseline drives the official bucket again");
  assert.deepEqual(clock.pendingDelays(), [], "successful complete baseline clears retry timers and pending-choice timer");
  directory.dispose();
});

test("R140 R2 authority: a later retry page that fails never leaves the host authoritative on the partial first page; old baseline stays and the next complete retry wins", async () => {
  const now = NOW;
  const oldCompleteX = completeAgent("x", { status: "running", updatedAt: iso(now), metadata: metadataWithChoices(choicesDoc("x")) });
  const host = createPagedHost("h1", [oldCompleteX, completeAgent("o1", { status: "running", updatedAt: iso(now), metadata: {} }), completeAgent("o2", { status: "running", updatedAt: iso(now), metadata: {} })], 2);
  const clock = createClock(now);
  const directory = new official.OfficialAgentStateDirectory({ getClient: () => host.api, pageLimit: 2, scheduler: clock.scheduler, now: clock.now });
  directory.setOnlineHosts(["h1"]);
  await flush();
  const oldSnapshot = new Map(directory.states);
  assert.equal(directory.isHostLive("h1"), true);
  host.failActive();
  await flush();
  const lightRow = rowOf(lightAgent("h1", "w1", "x", {
    status: "running",
    updatedAt: iso(now + 10_000),
    lastActivityAt: iso(now + 10_000),
    metadata: metadataWithChoices(choicesDoc("x", { cards: { "card-1": storedCard({ submission: { action: "submit", selectedIds: ["yes"], messageId: "m", submittedAt: now + 10_000, sendFailed: true } }) } })),
  }));
  const decorate = () => sessionModel.decorateSessionStates([lightRow], directory.states, directory.liveHostIds, now + 10_000)[0];
  directory.setLightStates(new Map([[official.agentStateKey("h1", "x"), { updatedAt: lightRow.updatedAt, pendingChoices: lightRow.pendingChoices }]]));
  assert.equal(sessionModel.sessionStateBucket(decorate()), "running");

  // First retry: page 2 held, then rejects.
  host.setAgents(Array.from({ length: 4 }, (_, i) => completeAgent(i === 0 ? "x" : `n${i}`, { status: "running", updatedAt: iso(now + 20_000), metadata: {} })));
  let rejectPage;
  host.setPlainHook((options, response) => new Promise((_resolve, reject) => { rejectPage = reject; }));
  await clock.runNext();
  await flush();
  assert.equal(typeof rejectPage, "function");
  assert.equal(directory.hasSubscription("h1"), true, "subscription held while second page pending");
  assert.equal(directory.isHostLive("h1"), false);
  assert.equal(sessionModel.sessionStateBucket(decorate()), "running");
  rejectPage(new Error("page 2 failed"));
  await flush();
  assert.equal(directory.isHostLive("h1"), false, "failed retry invalidates the partial connection");
  assert.equal(directory.hasSubscription("h1"), false, "failed retry subscription released");
  assert.equal(directory.liveHostIds.has("h1"), false);
  assert.deepEqual([...directory.states.entries()], [...oldSnapshot.entries()], "old complete baseline retained untouched");
  assert.equal(sessionModel.sessionStateBucket(decorate()), "running", "stale pending complete never overrides newer light after failed retry");
  assert.deepEqual(clock.pendingDelays(), [2000], "backoff advances to the second ladder step");

  // Next retry: all pages succeed -> committed baseline authoritative.
  host.setPlainHook(null);
  const next = [
    completeAgent("x", { status: "idle", updatedAt: iso(now + 30_000), metadata: {} }),
    completeAgent("n1", { status: "running", updatedAt: iso(now + 30_000), metadata: {} }),
    completeAgent("n2", { status: "running", updatedAt: iso(now + 30_000), metadata: {} }),
  ];
  host.setAgents(next);
  await clock.runNext();
  await flush();
  assert.equal(directory.isHostLive("h1"), true);
  assert.equal(directory.hasSubscription("h1"), true);
  assert.equal(directory.states.get(official.agentStateKey("h1", "x")).status, "idle");
  assert.equal(sessionModel.sessionStateBucket(decorate()), "done", "full new baseline wins once committed");
  assert.deepEqual(clock.pendingDelays(), []);
  directory.dispose();
});

// ---------------------------------------------------------------------------
// R5: session-workbench-goal display overlay (island parity, priority-safe).
// ---------------------------------------------------------------------------
const GOAL_BASE = (over = {}) => ({ active: true, archivedAt: null, ...over });
const LEGACY_RUN = GOAL_BASE({ loop: { state: "running" } });
const LEGACY_WAIT = GOAL_BASE({ loop: { state: "waiting" } });
const LEGACY_RESUME = GOAL_BASE({ loop: { state: "resuming" } });
const RETRY_AT = NOW + 60_000;
const RETRY_GRACE = 3_600_000;
const RETRY_CONFIRM = 30_000;
const RETRY_GOAL = GOAL_BASE({
  obstruction: { reason: "network_timeout", since: NOW },
  lastTurn: { turnId: "t1", outcome: "failed", at: NOW },
  retryPlan: { id: "plan-1", at: RETRY_AT, reason: "network_timeout", failures: 1, firstFailureAt: NOW, mode: "transient" },
});
const INTENT_GOAL = GOAL_BASE({
  lastTurn: { turnId: "t1", outcome: "failed", at: NOW },
  continuationIntent: { key: "k1", turnId: "t1", at: NOW - 1000, sentAt: NOW - 10_000, messageId: "m1", text: "continue", action: "goal-continue" },
});
const OFFICIAL = {
  idleAttention: { status: "idle", requiresAttention: true, attentionReason: "finished" },
  idleDone: { status: "idle" },
  running: { status: "running" },
  failed: { status: "error", requiresAttention: true, attentionReason: "error" },
  needsInput: { status: "idle", pendingPermissions: [{ id: "perm-1" }] },
  waiting: { status: "idle", waitingOn: 2 },
};
function goalBucket(id, officialPatch, metadata) {
  const complete = completeAgent(id, { ...officialPatch, updatedAt: iso(NOW), metadata });
  const row = rowOf(lightAgent("h1", "w1", id, {
    status: officialPatch.status,
    requiresAttention: officialPatch.requiresAttention === true,
    attentionReason: officialPatch.attentionReason ?? null,
    updatedAt: iso(NOW),
  }));
  const [decorated] = sessionModel.decorateSessionStates([row], new Map([[official.agentStateKey("h1", id), complete]]), new Set(["h1"]), NOW);
  return decorated;
}

test("R140 R5 goal overlay: active unstalled session-workbench-goal maps only official attention/done-idle to running, never overrides needs_input/failed/waiting, and rejects paused/obstructed/stale goals", () => {
  const withGoal = (goal) => (goal === undefined ? {} : { [GOAL_KEY]: goal });
  const cases = [
    // Priority: official higher buckets are never overwritten.
    ["needs_input approval + active goal", OFFICIAL.needsInput, withGoal(LEGACY_RUN), "needs_input"],
    ["failed unread error + active goal", OFFICIAL.failed, withGoal(LEGACY_RUN), "failed"],
    ["waiting waitingOn + active goal", OFFICIAL.waiting, withGoal(LEGACY_RUN), "waiting"],
    ["running stays running with paused goal", OFFICIAL.running, withGoal(GOAL_BASE({ loop: { state: "running" }, paused: true })), "running"],
    // Attention (idle + finished unread): active unstalled goal -> running.
    ["attention + legacy running goal", OFFICIAL.idleAttention, withGoal(LEGACY_RUN), "running"],
    ["attention + legacy waiting goal", OFFICIAL.idleAttention, withGoal(LEGACY_WAIT), "running"],
    ["attention + legacy resuming goal", OFFICIAL.idleAttention, withGoal(LEGACY_RESUME), "running"],
    ["attention + fresh draft active goal (island parity: attention->running)", OFFICIAL.idleAttention, withGoal(GOAL_BASE()), "running"],
    ["attention + valid retryPlan within grace", OFFICIAL.idleAttention, withGoal(RETRY_GOAL), "running"],
    ["attention + failed with valid continuation intent", OFFICIAL.idleAttention, withGoal(INTENT_GOAL), "running"],
    ["attention + lastTurn completed (waiting) active", OFFICIAL.idleAttention, withGoal(GOAL_BASE({ lastTurn: { turnId: "t1", outcome: "completed", at: NOW } })), "running"],
    ["attention + switch relay active", OFFICIAL.idleAttention, withGoal(GOAL_BASE({ lastTurn: { turnId: "t1", outcome: "canceled", at: NOW, interruptedBySwitch: true } })), "running"],
    // Done (idle already read): requires a real active unstalled loop state.
    ["done + legacy running goal", OFFICIAL.idleDone, withGoal(LEGACY_RUN), "running"],
    ["done + legacy waiting goal", OFFICIAL.idleDone, withGoal(LEGACY_WAIT), "running"],
    ["done + legacy resuming goal", OFFICIAL.idleDone, withGoal(LEGACY_RESUME), "running"],
    ["done + valid retryPlan within grace", OFFICIAL.idleDone, withGoal(RETRY_GOAL), "running"],
    ["done + valid continuation intent", OFFICIAL.idleDone, withGoal(INTENT_GOAL), "running"],
    ["done + lastTurn completed (waiting) active", OFFICIAL.idleDone, withGoal(GOAL_BASE({ lastTurn: { turnId: "t1", outcome: "completed", at: NOW } })), "running"],
    ["done + fresh draft active no-loop goal stays done", OFFICIAL.idleDone, withGoal(GOAL_BASE()), "done"],
    // Never running for inactive/archived/paused/obstructed/stalled/malformed goals.
    ["attention + active=false", OFFICIAL.idleAttention, withGoal(GOAL_BASE({ active: false, loop: { state: "running" } })), "attention"],
    ["done + active=false", OFFICIAL.idleDone, withGoal(GOAL_BASE({ active: false, loop: { state: "running" } })), "done"],
    ["attention + archivedAt non-null", OFFICIAL.idleAttention, withGoal(GOAL_BASE({ archivedAt: NOW, loop: { state: "running" } })), "attention"],
    ["done + archivedAt non-null", OFFICIAL.idleDone, withGoal(GOAL_BASE({ archivedAt: NOW, loop: { state: "running" } })), "done"],
    ["attention + paused overrides loop/retryPlan", OFFICIAL.idleAttention, withGoal({ ...RETRY_GOAL, loop: { state: "running" }, paused: true }), "attention"],
    ["done + paused overrides loop/retryPlan", OFFICIAL.idleDone, withGoal({ ...RETRY_GOAL, loop: { state: "running" }, paused: true }), "done"],
    ["attention + legacy stalled", OFFICIAL.idleAttention, withGoal(GOAL_BASE({ loop: { state: "stalled", reason: "max_continuations" } })), "attention"],
    ["done + legacy stalled", OFFICIAL.idleDone, withGoal(GOAL_BASE({ loop: { state: "stalled", reason: "max_continuations" } })), "done"],
    ["attention + old loop running at maxContinuations", OFFICIAL.idleAttention, withGoal(GOAL_BASE({ loop: { state: "running" }, maxContinuations: 3, continuationCount: 3 })), "attention"],
    ["done + old loop running at maxContinuations", OFFICIAL.idleDone, withGoal(GOAL_BASE({ loop: { state: "running" }, maxContinuations: 3, continuationCount: 3 })), "done"],
    ["attention + terminal obstruction (unrecoverable) with residual retryPlan/loop", OFFICIAL.idleAttention, withGoal({ ...RETRY_GOAL, loop: { state: "running" }, obstruction: { reason: "unrecoverable", since: NOW } }), "attention"],
    ["done + terminal obstruction (user_stopped)", OFFICIAL.idleDone, withGoal({ ...LEGACY_RUN, obstruction: { reason: "user_stopped", since: NOW } }), "done"],
    ["done + terminal obstruction (no_progress)", OFFICIAL.idleDone, withGoal({ ...LEGACY_RUN, obstruction: { reason: "no_progress", since: NOW } }), "done"],
    ["done + terminal obstruction (too_frequent)", OFFICIAL.idleDone, withGoal({ ...LEGACY_RUN, obstruction: { reason: "too_frequent", since: NOW } }), "done"],
    ["done + terminal obstruction (retry_exhausted)", OFFICIAL.idleDone, withGoal({ ...LEGACY_RUN, obstruction: { reason: "retry_exhausted", since: NOW } }), "done"],
    ["attention + delivery_unknown obstruction", OFFICIAL.idleAttention, withGoal({ ...LEGACY_RUN, obstruction: { reason: "delivery_unknown", since: NOW } }), "attention"],
    ["done + nonterminal obstruction without retryPlan", OFFICIAL.idleDone, withGoal(GOAL_BASE({ loop: { state: "running" }, obstruction: { reason: "turn_failed", since: NOW } })), "done"],
    ["attention + nonterminal obstruction without retryPlan", OFFICIAL.idleAttention, withGoal(GOAL_BASE({ loop: { state: "running" }, obstruction: { reason: "quota_wait", since: NOW } })), "attention"],
    ["attention + invalid retryPlan leaks no active state", OFFICIAL.idleAttention, withGoal({ ...RETRY_GOAL, retryPlan: { ...RETRY_GOAL.retryPlan, failures: 0 } }), "attention"],
    ["done + invalid retryPlan fails closed", OFFICIAL.idleDone, withGoal({ ...RETRY_GOAL, retryPlan: { ...RETRY_GOAL.retryPlan, mode: "bogus" } }), "done"],
    ["attention + lastTurn canceled without switch", OFFICIAL.idleAttention, withGoal(GOAL_BASE({ loop: { state: "running" }, lastTurn: { turnId: "t1", outcome: "canceled", at: NOW } })), "attention"],
    ["done + lastTurn failed without intent/retryPlan", OFFICIAL.idleDone, withGoal(GOAL_BASE({ loop: { state: "running" }, lastTurn: { turnId: "t1", outcome: "failed", at: NOW } })), "done"],
    ["attention + malformed pending intent (messageId only) releases", OFFICIAL.idleAttention, withGoal(GOAL_BASE({ lastTurn: { turnId: "t1", outcome: "failed", at: NOW }, continuationIntent: { key: "k1", turnId: "t1", at: NOW, messageId: "m1" } })), "attention"],
    ["attention + malformed goal string", OFFICIAL.idleAttention, withGoal("garbage"), "attention"],
    ["done + malformed goal array", OFFICIAL.idleDone, withGoal([LEGACY_RUN]), "done"],
    ["done + missing goal metadata", OFFICIAL.idleDone, {}, "done"],
  ];
  for (const [name, officialPatch, metadata, expected] of cases) {
    const row = goalBucket("goal-agent", officialPatch, metadata);
    assert.equal(sessionModel.sessionStateBucket(row), expected, name);
    if (expected === "running") assert.equal(sessionModel.sessionStatusLabel(row), "运行中", `${name}: label follows effective bucket`);
  }

  // Time-dependent boundaries: retryPlan grace and continuation confirmation window.
  const retryRow = goalBucket("goal-agent", OFFICIAL.idleDone, withGoal(RETRY_GOAL));
  assert.equal(sessionModel.sessionStateBucket(retryRow), "running");
  const complete = completeAgent("goal-agent", { ...OFFICIAL.idleDone, metadata: withGoal(RETRY_GOAL), updatedAt: iso(RETRY_AT) });
  const row = rowOf(lightAgent("h1", "w1", "goal-agent", { status: "idle", updatedAt: iso(RETRY_AT) }));
  const at = (ms) => sessionModel.decorateSessionStates([row], new Map([[official.agentStateKey("h1", "goal-agent"), complete]]), new Set(["h1"]), ms)[0];
  assert.equal(sessionModel.sessionStateBucket(at(RETRY_AT)), "running", "at retryPlan.at is active waiting");
  assert.equal(sessionModel.sessionStateBucket(at(RETRY_AT + RETRY_GRACE)), "running", "at at+1h grace boundary still active");
  assert.equal(sessionModel.sessionStateBucket(at(RETRY_AT + RETRY_GRACE + 1)), "done", "past the 1h grace, an orphan retryPlan is not running");
  const attentionComplete = completeAgent("goal-agent", { ...OFFICIAL.idleAttention, metadata: withGoal(RETRY_GOAL), updatedAt: iso(RETRY_AT) });
  const attentionRow = rowOf(lightAgent("h1", "w1", "goal-agent", { ...OFFICIAL.idleAttention, updatedAt: iso(RETRY_AT) }));
  const attentionAt = (ms) => sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([attentionRow], new Map([[official.agentStateKey("h1", "goal-agent"), attentionComplete]]), new Set(["h1"]), ms)[0]);
  assert.equal(attentionAt(RETRY_AT + RETRY_GRACE), "running");
  assert.equal(attentionAt(RETRY_AT + RETRY_GRACE + 1), "attention", "stale orphan retryPlan releases the unread finished row");

  const intentComplete = completeAgent("goal-agent", { ...OFFICIAL.idleDone, metadata: withGoal(INTENT_GOAL), updatedAt: iso(NOW) });
  const intentAt = (ms) => sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([row], new Map([[official.agentStateKey("h1", "goal-agent"), intentComplete]]), new Set(["h1"]), ms)[0]);
  assert.equal(intentAt(NOW), "running", "sent intent inside 30s confirmation window is resuming");
  const intentSentAt = NOW - 10_000;
  assert.equal(intentAt(intentSentAt + RETRY_CONFIRM - 1), "running", "one millisecond before confirmationWindow still resuming");
  assert.equal(intentAt(intentSentAt + RETRY_CONFIRM), "done", "confirmed intent at confirmationWindow is released");

  // R50 pending choices remains highest priority even over an active goal.
  const pendingMeta = { [GOAL_KEY]: LEGACY_RUN, [KEY]: choicesDoc("goal-agent") };
  const pendingRow = goalBucket("goal-agent", OFFICIAL.idleDone, pendingMeta);
  assert.equal(sessionModel.sessionStateBucket(pendingRow), "needs_input", "pending choices stays orange over an active goal");
});

test("R140 R5 goal overlay: light fallback carries only a compact goal activity projection and drives running/priority/gone lifecycle without raw goal text", () => {
  const secretGoalText = "私密目标正文-不应进入会话组标题";
  const goal = { ...LEGACY_RUN, version: 1, agentId: "goal-agent", text: secretGoalText };
  // Light attention row while the complete directory is degraded/absent.
  const light = lightAgent("h1", "w1", "goal-agent", { ...OFFICIAL.idleAttention, updatedAt: iso(NOW), metadata: { [GOAL_KEY]: goal } });
  const group = sessionModel.encodeSessionGroup(light);
  assert.equal(group.title.includes(secretGoalText), false, "light wire never copies raw goal text");
  const row = sessionModel.decodeSessionSnapshot(group.title);
  assert.ok(row);
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([row], null, new Set(), NOW)[0]), "running", "degraded light fallback maps active attention goal to running");
  const pausedLight = lightAgent("h1", "w1", "paused-agent", { ...OFFICIAL.idleAttention, updatedAt: iso(NOW), metadata: { [GOAL_KEY]: { ...goal, paused: true } } });
  const pausedRow = rowOf(pausedLight);
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([pausedRow], null, new Set(), NOW)[0]), "attention", "paused light goal stays attention");
  const doneLight = lightAgent("h1", "w1", "done-agent", { ...OFFICIAL.idleDone, updatedAt: iso(NOW), metadata: { [GOAL_KEY]: goal } });
  const doneRow = rowOf(doneLight);
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([doneRow], null, new Set(), NOW)[0]), "running", "degraded light done row with active loop is running");
  // Retry plan absolute timing survives the light projection and is evaluated at decorate time.
  const retryLight = lightAgent("h1", "w1", "goal-agent", { ...OFFICIAL.idleDone, updatedAt: iso(RETRY_AT), metadata: { [GOAL_KEY]: RETRY_GOAL } });
  const retryRow = rowOf(retryLight);
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([retryRow], null, new Set(), RETRY_AT)[0]), "running", "light retryPlan active inside grace");
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([retryRow], null, new Set(), RETRY_AT + RETRY_GRACE)[0]), "running", "light retryPlan at grace boundary");
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([retryRow], null, new Set(), RETRY_AT + RETRY_GRACE + 1)[0]), "done", "light retryPlan past grace is released");
  const intentLight = lightAgent("h1", "w1", "goal-agent", { ...OFFICIAL.idleDone, updatedAt: iso(NOW), metadata: { [GOAL_KEY]: INTENT_GOAL } });
  const intentRow = rowOf(intentLight);
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([intentRow], null, new Set(), NOW + RETRY_CONFIRM - 10_000 - 1)[0]), "running");
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([intentRow], null, new Set(), NOW + RETRY_CONFIRM - 10_000)[0]), "done", "light confirmed intent stale at confirmationWindow");
  // Malformed wire summary fails closed, row remains usable.
  const forged = sessionModel.decodeSessionSnapshot(JSON.stringify({ ...JSON.parse(group.title), goalActivity: { bogus: true } }));
  assert.ok(forged);
  assert.equal(forged.goalActivity, undefined, "malformed goal activity ignored");
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([forged], null, new Set(), NOW)[0]), "attention");
  // Priority on light rows too: waiting is never upgraded to running.
  const waitingLight = lightAgent("h1", "w1", "wait-agent", { status: "idle", backgroundWork: { count: 2 }, updatedAt: iso(NOW), metadata: { [GOAL_KEY]: goal } });
  const waitingRow = rowOf(waitingLight);
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([waitingRow], null, new Set(), NOW)[0]), "waiting");
});

// ---------------------------------------------------------------------------
// R4 / R7: documentation and environment declarations.
// ---------------------------------------------------------------------------
test("R140 R4 docs: active REQ-05 reflects r6 Modal overlay / SM 28-12-12 geometry and CHANGELOG no longer points at a missing top Unreleased section", () => {
  const requirements = readFileSync(new URL("../REQUIREMENTS.md", import.meta.url), "utf8");
  const req05 = requirements.slice(requirements.indexOf("### REQ-05："), requirements.indexOf("### REQ-06："));
  assert.ok(req05.includes("`active`"), "REQ-05 remains active");
  for (const obsolete of ["MenuRowReservation", "MenuFlowSpacer", "onMeasuredHeight", "menu.bottom≤nextRow.top", "margin≥16", "md32"]) {
    assert.equal(req05.includes(obsolete), false, `active REQ-05 retires obsolete r4 r4-inline requirement: ${obsolete}`);
  }
  for (const current of ["Modal", "r6", "28", "12", "44", "AnchorCompactButton"]) {
    assert.ok(req05.includes(current), `active REQ-05 states current r6 contract token: ${current}`);
  }
  const changelog = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
  assert.equal(changelog.includes("派单 207-B 修复见顶部 `## Unreleased`"), false, "stale Unreleased pointer removed from v0.12.6 historical note");
  assert.ok(changelog.includes("派单 207-B"), "207-B history retained");
  const overview = readFileSync(new URL("../OVERVIEW.md", import.meta.url), "utf8");
  assert.equal(/^#{2,3}\s+Unreleased\b/im.test(overview), false, "OVERVIEW carries no Unreleased history section (CHANGELOG is sole history)");
  const reqText = requirements.slice(requirements.indexOf("### REQ-16："));
  for (const label of ["R1", "R2", "R3", "R4", "R5", "R6", "R7"]) assert.ok(reqText.includes(label), `REQ-16 registers ${label}`);
  for (const binding of ["tests/r140-audit-fixes.test.mjs", "tests/browser/ui.test.mjs"]) assert.ok(reqText.includes(binding), `REQ-16 binds ${binding}`);
});

test("R140 R7 engines: package.json declares node >=22.15.0 without changing version/deps and dev/release docs state the Node 24 requirement", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.version, "0.12.9", "version stays 0.12.9");
  assert.deepEqual(pkg.engines, { node: ">=22.15.0" }, "engines.node declared");
  assert.deepEqual(pkg.dependencies, { "@getpaseo/protocol": "0.22.4", ws: "8.23.2" }, "runtime dependencies untouched");
  const releasing = readFileSync(new URL("../RELEASING.md", import.meta.url), "utf8");
  assert.ok(releasing.includes("22.15.0"), "RELEASING states minimum Node");
  assert.ok(releasing.includes("Node 24") || releasing.includes("v24"), "RELEASING recommends Node 24");
  const overview = readFileSync(new URL("../OVERVIEW.md", import.meta.url), "utf8");
  assert.ok(overview.includes("22.15.0"), "OVERVIEW dev section states minimum Node");
  assert.ok(overview.includes("engines.node"), "OVERVIEW references engines.node");
});
