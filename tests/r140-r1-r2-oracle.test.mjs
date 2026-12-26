/**
 * R140 r2 — R1 exact alignment against the REAL session-workbench v0.7.4
 * `shared/choices.ts` + zod@4.6.7 contract.
 *
 * The deterministic counterexamples below ALWAYS run (they assert explicit
 * expected counts and do not depend on any external checkout). When a real
 * session-workbench v0.7.4 checkout is located (SESSION_WORKBENCH_ROOT), the
 * same cases and a seeded fuzz corpus are additionally compared field-by-field
 * with the real `choicesDocSchema` / `summarizePendingChoices` functions.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as official from "../client/official-agent-state.ts";
import * as sessionModel from "../client/session-model.ts";
import { SESSION_WORKBENCH_ORACLE as oracle } from "./r140-session-workbench-oracle.mjs";

const KEY = "session-workbench-choices";
const NOW = Date.parse("2026-12-24T12:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString();
const refKey = (hostId, id) => JSON.stringify([hostId, id]);
const agentRef = (hostId, id) => ({ kind: "agent", key: refKey(hostId, id), hostId, id });
const wsRef = (hostId, id) => ({ kind: "workspace", key: refKey(hostId, id), hostId, id });

if (oracle.available) {
  console.log(`[R140 r2 oracle] REAL session-workbench v${oracle.version} + zod ${oracle.zodVersion} loaded from ${oracle.root}`);
} else {
  console.log(`[R140 r2 oracle] real checkout unavailable (${oracle.reason}); deterministic contract counterexamples still run in full`);
}

function baseCard(over = {}) {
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
function baseDoc(over = {}, agentId = "agent-1") {
  return {
    version: 1,
    agentId,
    nextSeq: 2,
    archivedAt: null,
    updatedAt: NOW - 60_000,
    cards: { "card-1": baseCard() },
    ...over,
  };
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
    metadata: {},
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
function lightRow(owner, doc) {
  const group = sessionModel.encodeSessionGroup(lightAgent("h1", "w1", owner, { metadata: { [KEY]: doc } }));
  const row = sessionModel.decodeSessionSnapshot(group.title);
  assert.ok(row);
  return row;
}
function fullStatus(owner, doc, now = NOW) {
  return official.pendingUserChoicesStatus(completeAgent(owner, { metadata: { [KEY]: doc } }), now);
}
/** Assert explicit expected result AND, when available, equality with the real workbench oracle. */
function assertDoc(name, doc, { owner = "agent-1", now = NOW, count, earliest = null, checkOracle = true }) {
  const actual = fullStatus(owner, doc, now);
  assert.equal(actual.pending, count > 0, `${name}: pending`);
  assert.equal(actual.count, count, `${name}: pending count`);
  assert.equal(actual.earliestExpiresAt, earliest, `${name}: earliest expiry`);
  if (checkOracle && oracle.available) {
    const expected = oracle.summarizePendingChoices(doc, now, owner);
    assert.deepEqual(
      { pending: actual.pending, count: actual.count, earliestExpiresAt: actual.earliestExpiresAt },
      { pending: expected.count > 0, count: expected.count, earliestExpiresAt: expected.earliestExpiresAt },
      `${name}: real session-workbench v${oracle.version} oracle differential`,
    );
  }
  return actual;
}
function assertLight(name, owner, doc, expectedExpiries) {
  const row = lightRow(owner, doc);
  if (expectedExpiries === undefined) {
    assert.equal(row.pendingChoices, undefined, `${name}: light wire has no pending summary`);
  } else {
    assert.deepEqual(row.pendingChoices, { expiresAt: expectedExpiries }, `${name}: light wire summary`);
  }
  if (oracle.available) {
    // now = -1: every schema-valid open card has expiresAt >= 0 > -1, so the
    // real oracle reports all open cards; archived/invalid/foreign docs -> 0.
    const allOpen = oracle.summarizePendingChoices(doc, -1, owner);
    if (expectedExpiries === undefined) assert.equal(allOpen.count, 0, `${name}: oracle light summary absent`);
    else {
      assert.equal(allOpen.count, expectedExpiries.length, `${name}: oracle light summary count`);
      assert.equal(allOpen.earliestExpiresAt, Math.min(...expectedExpiries), `${name}: oracle light summary earliest`);
    }
  }
}

// ---------------------------------------------------------------------------
// 1. Unicode code-point length across all 17 bounded string fields.
// ---------------------------------------------------------------------------
test("R140 r2 R1 Unicode code points: all 17 bounded string fields count code points (emoji max valid, max+1 rejected) across full snapshot, light wire and expiry timer", async () => {
  const E = "😀"; // one code point, two UTF-16 units; lone surrogate below also counts one
  const limit = (n) => E.repeat(n);
  const cardDoc = (over = {}) => baseDoc({ cards: { c: baseCard({ cardId: "c", ...over }) } });
  const submittedCard = (over = {}) => baseCard({
    cardId: "target",
    expiresAt: NOW + 1000,
    submission: { action: "submit", selectedIds: ["yes"], messageId: "m", submittedAt: NOW, sendFailed: false, ...over },
  });
  const resolvedCard = (over = {}) => baseCard({
    cardId: "target",
    expiresAt: NOW + 1000,
    resolved: { at: NOW - 1, reason: "withdrawn", ...over },
  });
  const withBaseSibling = (target) => baseDoc({ cards: { base: baseCard({ cardId: "base", expiresAt: NOW + 60_000 }), target } });
  const cases = [];
  const add = (name, valid, invalid, owner = "agent-1") => cases.push({ name, valid, invalid, owner });
  const empty = baseCard();
  add("doc.agentId max256", baseDoc({}, limit(256)), baseDoc({}, limit(257)), limit(256));
  add("card.cardId max64", cardDoc({ cardId: limit(64) }), cardDoc({ cardId: limit(65) }));
  add("card.inputKey max8000", cardDoc({ inputKey: limit(8000) }), cardDoc({ inputKey: limit(8001) }));
  add("card.title max120", cardDoc({ title: limit(120) }), cardDoc({ title: limit(121) }));
  add("card.hint max300", cardDoc({ hint: limit(300) }), cardDoc({ hint: limit(301) }));
  add("card.detail max2000", cardDoc({ detail: limit(2000) }), cardDoc({ detail: limit(2001) }));
  add("card.notePlaceholder max200", cardDoc({ notePlaceholder: limit(200) }), cardDoc({ notePlaceholder: limit(201) }));
  add("group.label trimmed max80", cardDoc({ groups: [{ id: "g1", label: ` ${limit(80)} ` }] }), cardDoc({ groups: [{ id: "g1", label: ` ${limit(81)} ` }] }));
  add("item.label trimmed max160", cardDoc({ items: [{ id: "yes", label: ` ${limit(160)} ` }] }), cardDoc({ items: [{ id: "yes", label: ` ${limit(161)} ` }] }));
  add("item.description trimmed max300", cardDoc({ items: [{ id: "yes", label: "yes", description: ` ${limit(300)} ` }] }), cardDoc({ items: [{ id: "yes", label: "yes", description: ` ${limit(301)} ` }] }));
  add("item.detail trimmed max600", cardDoc({ items: [{ id: "yes", label: "yes", detail: ` ${limit(600)} ` }] }), cardDoc({ items: [{ id: "yes", label: "yes", detail: ` ${limit(601)} ` }] }));
  add("action.label trimmed max40", cardDoc({ actions: [{ id: "submit", label: ` ${limit(40)} ` }] }), cardDoc({ actions: [{ id: "submit", label: ` ${limit(41)} ` }] }));
  add("submission.action max32", withBaseSibling(submittedCard({ action: limit(32) })), withBaseSibling(submittedCard({ action: limit(33) })));
  add("submission.selectedIds[] max32", withBaseSibling(submittedCard({ selectedIds: [limit(32)] })), withBaseSibling(submittedCard({ selectedIds: [limit(33)] })));
  add("submission.note max4000", withBaseSibling(submittedCard({ note: limit(4000) })), withBaseSibling(submittedCard({ note: limit(4001) })));
  add("submission.messageId max256", withBaseSibling(submittedCard({ messageId: limit(256) })), withBaseSibling(submittedCard({ messageId: limit(257) })));
  add("resolved.note max300", withBaseSibling(resolvedCard({ note: limit(300) })), withBaseSibling(resolvedCard({ note: limit(301) })));
  assert.equal(cases.length, 17, "all 17 bounded string fields are covered");
  // The exact audit counterexample: a 61-emoji title is 61 code points (122
  // UTF-16 units) and must not invalidate itself or its normal sibling card.
  const emojiCard = baseCard({ cardId: "emoji", title: limit(61), expiresAt: NOW + 8000 });
  const normalSibling = baseCard({ cardId: "normal", expiresAt: NOW + 3000 });
  const emojiDoc = baseDoc({ cards: { emoji: emojiCard, normal: normalSibling } });
  assertDoc("61-emoji title + normal sibling", emojiDoc, { count: 2, earliest: NOW + 3000 });
  assertLight("61-emoji title + normal sibling", "agent-1", emojiDoc, [NOW + 8000, NOW + 3000]);

  for (const { name, valid, invalid, owner } of cases) {
    assertDoc(`${name} valid`, valid, { owner, count: 1, earliest: NOW + 60_000 });
    assertLight(`${name} valid`, owner, valid, [NOW + 60_000]);
    assertDoc(`${name} max+1 invalid`, invalid, { owner, count: 0 });
    assertLight(`${name} max+1 invalid`, owner, invalid, undefined);
  }
  // Lone surrogates count as one code point each, not zero and not two.
  const lone = "\uD800";
  assertDoc("title 120 lone surrogates valid", cardDoc({ title: lone.repeat(120) }), { count: 1, earliest: NOW + 60_000 });
  assertDoc("title 121 lone surrogates invalid", cardDoc({ title: lone.repeat(121) }), { count: 0 });
  // Mixed astral + BMP + lone surrogate: codepoint count exactly 120.
  const mixed = `${limit(60)}${lone.repeat(30)}abc${"中".repeat(27)}`; // 60+30+3+27 = 120
  assertDoc("title mixed codepoints 120 valid", cardDoc({ title: mixed }), { count: 1, earliest: NOW + 60_000 });
  assertDoc("title mixed codepoints 121 invalid", cardDoc({ title: `${mixed}x` }), { count: 0 });

  // Third integration point: the single directory expiry timer consumes the
  // same parsed snapshot and arms at the earliest valid pending expiry.
  const delays = [];
  let activeObserver = null;
  let current = [completeAgent("agent-emoji", { metadata: { [KEY]: emojiDocOwned(emojiCard, normalSibling) } })];
  function emojiDocOwned(first, second) {
    return baseDoc({ cards: { emoji: first, normal: second } }, "agent-emoji");
  }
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
  const scheduler = {
    setTimeout(_cb, delay) { delays.push(delay); return delays.length; },
    clearTimeout() {},
  };
  const directory = new official.OfficialAgentStateDirectory({
    getClient: () => host.api,
    scheduler,
    now: () => NOW,
  });
  directory.setOnlineHosts(["h1"]);
  await flush();
  assert.equal(delays.includes(3000), true, "valid emoji-title document arms the single expiry timer at the earliest valid pending card (3000ms)");
  const push = (agent) => activeObserver?.update({ type: "agent_update", payload: { kind: "upsert", agent } });
  push(completeAgent("agent-emoji", {
    updatedAt: iso(NOW + 10),
    metadata: { [KEY]: baseDoc({ cards: { emoji: baseCard({ cardId: "emoji", title: `${limit(61)}x`, expiresAt: NOW + 8000 }), normal: normalSibling } }, "agent-emoji") },
  }));
  assert.equal(delays.filter((d) => d === 8000).length, 0, "the overlong emoji card rejects the whole document: no phantom 8000ms timer from its valid sibling");
  push(completeAgent("agent-emoji", {
    updatedAt: iso(NOW + 20),
    metadata: { [KEY]: baseDoc({ cards: { emoji: baseCard({ cardId: "emoji", title: limit(61), expiresAt: NOW + 8000 }) } }, "agent-emoji") },
  }));
  assert.equal(delays.at(-1), 8000, "repairing the emoji title arms its real expiry");
  directory.dispose();
});

async function flush() {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  await Promise.resolve();
}

// ---------------------------------------------------------------------------
// 2. z.record(z.string(), card) container + key rules.
// ---------------------------------------------------------------------------
test("R140 r2 R1 cards record: plain-object-only, enumerable symbols rejected, non-enumerable/inherited ignored, own enumerable __proto__ skipped before read", () => {
  const good = baseCard({ cardId: "good", expiresAt: NOW + 5000 });
  const ghost = baseCard({ cardId: "ghost", expiresAt: NOW + 1000 });
  const withCards = (cards) => baseDoc({ cards });
  const cases = [];
  const add = (name, doc, valid, count, earliest = null) => cases.push({ name, doc, valid, count, earliest });
  add("plain object baseline", baseDoc(), true, 1, NOW + 60_000);
  const jsonProto = JSON.parse('{"__proto__":' + JSON.stringify(ghost) + '}');
  add("JSON own enumerable __proto__ only -> skipped, no phantom orange", withCards(jsonProto), true, 0);
  const jsonProtoSibling = JSON.parse('{"__proto__":' + JSON.stringify(ghost) + ',"good":' + JSON.stringify(good) + '}');
  add("JSON own enumerable __proto__ + valid sibling -> only sibling counts/earliest", withCards(jsonProtoSibling), true, 1, NOW + 5000);
  const nullProto = Object.create(null);
  nullProto.good = good;
  add("Object.create(null) plain record accepted", withCards(nullProto), true, 1, NOW + 5000);
  const customProto = Object.create({ inherited: ghost });
  customProto.good = good;
  add("ordinary inherited record keys ignored", withCards(customProto), true, 1, NOW + 5000);
  const inheritedOnly = Object.create({ inherited: ghost });
  add("inherited-only card keys ignored", withCards(inheritedOnly), true, 0);
  const nonEnumString = { good };
  Object.defineProperty(nonEnumString, "hidden", { value: ghost, enumerable: false, configurable: true });
  add("non-enumerable string card key ignored", withCards(nonEnumString), true, 1, NOW + 5000);
  const nonEnumSymbol = { good };
  Object.defineProperty(nonEnumSymbol, Symbol("hidden"), { value: ghost, enumerable: false, configurable: true });
  add("non-enumerable symbol key ignored", withCards(nonEnumSymbol), true, 1, NOW + 5000);
  const enumSymbol = { good };
  enumSymbol[Symbol("visible")] = ghost;
  add("own enumerable symbol key rejects whole record even with valid sibling", withCards(enumSymbol), false, 0);
  const symbolOnly = { [Symbol("only")]: ghost };
  add("own enumerable symbol key only rejects whole record", withCards(symbolOnly), false, 0);
  const protoThrowing = { good };
  Object.defineProperty(protoThrowing, "__proto__", { enumerable: true, configurable: true, get() { throw new Error("__proto__ value must never be read"); } });
  add("own enumerable __proto__ throwing getter skipped before read, valid sibling survives", withCards(protoThrowing), true, 1, NOW + 5000);
  const nonPlain = [
    ["Date instance with card property", () => { const v = new Date(); v.good = good; return v; }],
    ["Map instance with card property", () => { const v = new Map(); v.good = good; return v; }],
    ["Set instance with card property", () => { const v = new Set(); v.good = good; return v; }],
    ["RegExp instance with card property", () => { const v = /r140/; v.good = good; return v; }],
    ["class instance with card field", () => { class FakeCards { constructor() { this.good = good; } } return new FakeCards(); }],
    ["Uint8Array typed array with card property", () => { const v = new Uint8Array(2); v.good = good; return v; }],
    ["array with card property", () => { const v = []; v.good = good; return v; }],
  ];
  for (const [name, make] of nonPlain) add(name, withCards(make()), false, 0);
  // Own constructor override matching Zod's isPlainObject semantics.
  const ownCtorUndefined = Object.create(null);
  ownCtorUndefined.constructor = undefined; // own enumerable key would itself be a card -> invalid, not a plain-container pass
  add("own enumerable constructor key is still a record key", withCards(ownCtorUndefined), false, 0);

  for (const { name, doc, valid, count, earliest } of cases) {
    assertDoc(name, doc, { count, earliest });
    if (oracle.available) {
      assert.equal(oracle.choicesDocSchema.safeParse(doc).success, valid, `${name}: real choicesDocSchema validity`);
    }
    assertLight(name, "agent-1", doc, count > 0 ? [earliest] : undefined);
  }
});

// ---------------------------------------------------------------------------
// 3. Seven strict objects: inherited known fields, for...in unknown keys,
//    resolved array rejection, prototype pollution, dynamic injection.
// ---------------------------------------------------------------------------
const OPEN_TARGET = NOW + 60_000;
function cardDoc(over = {}) {
  return baseDoc({ cards: { target: baseCard({ cardId: "target", ...over }) } });
}
/** Wrap an already-built card object verbatim (keeps prototypes/getters/Proxies). */
function docWithTargetCard(card) {
  return baseDoc({ cards: { target: card } });
}
function withBaseSibling(target) {
  return baseDoc({ cards: { base: baseCard({ cardId: "base", expiresAt: OPEN_TARGET }), target } });
}
function submittedTarget(submission) {
  return baseCard({ cardId: "target", expiresAt: NOW + 1000, submission });
}
function resolvedTarget(resolved) {
  return baseCard({ cardId: "target", expiresAt: NOW + 1000, resolved });
}
function inheritedAll(fields) {
  return Object.create(fields);
}
function ownWithInheritedUnknown(fields) {
  return Object.assign(Object.create({ r140UnknownInherited: true }), fields);
}
function injectingGetter(target, key, value, injectedKey = "r140InjectedDuringRead") {
  Object.defineProperty(target, key, {
    enumerable: true,
    configurable: true,
    get() {
      if (!Object.prototype.hasOwnProperty.call(target, injectedKey)) {
        Object.defineProperty(target, injectedKey, { value: true, enumerable: true, configurable: true, writable: true });
      }
      return value;
    },
  });
  return target;
}

test("R140 r2 R1 strict objects: inherited known fields are read like Zod; inherited unknown keys, Object.prototype pollution and read-time injected unknown keys reject the whole document; resolved rejects arrays", () => {
  // --- inherited known fields accepted for each of the 7 strict shapes ---
  const inhDoc = Object.create(baseDoc());
  assertDoc("doc: inherited known fields accepted", inhDoc, { count: 1, earliest: NOW + 60_000 });
  const inhCard = Object.create(baseCard({ cardId: "target" }));
  assertDoc("card: inherited known fields accepted", docWithTargetCard(inhCard), { count: 1, earliest: NOW + 60_000 });
  const inhGroup = inheritedAll({ id: "g1", label: "继承组" });
  assertDoc("group: inherited known fields accepted", cardDoc({ groups: [inhGroup] }), { count: 1, earliest: NOW + 60_000 });
  const inhItem = inheritedAll({ id: "yes", label: "继承项", description: "说明", recommended: true, detail: "细节", groupId: "g1", defaultChecked: true });
  assertDoc("item: inherited known fields accepted", cardDoc({ items: [inhItem] }), { count: 1, earliest: NOW + 60_000 });
  const inhAction = inheritedAll({ id: "submit", label: "继承动作", kind: "danger", submitsSelections: false });
  assertDoc("action: inherited known fields accepted", cardDoc({ actions: [inhAction] }), { count: 1, earliest: NOW + 60_000 });
  const inhSubmission = inheritedAll({ action: "submit", selectedIds: ["yes"], note: "说明", messageId: "m1", submittedAt: NOW - 1, sendFailed: false, delivery: "sent" });
  assertDoc("submission: inherited known fields accepted", withBaseSibling(submittedTarget(inhSubmission)), { count: 1, earliest: OPEN_TARGET });
  const inhResolved = inheritedAll({ at: NOW - 1, reason: "withdrawn", note: "说明" });
  assertDoc("resolved: inherited known fields accepted", withBaseSibling(resolvedTarget(inhResolved)), { count: 1, earliest: OPEN_TARGET });

  // --- inherited unknown key on own-valid objects: for...in must reject ---
  const badDoc = ownWithInheritedUnknown(baseDoc());
  assertDoc("doc: own valid + inherited unknown key rejected", badDoc, { count: 0 });
  const badCard = ownWithInheritedUnknown(baseCard({ cardId: "target" }));
  assertDoc("card: own valid + inherited unknown key rejected", docWithTargetCard(badCard), { count: 0 });
  assertDoc("group: own valid + inherited unknown key rejected", cardDoc({ groups: [ownWithInheritedUnknown({ id: "g1", label: "组" })] }), { count: 0 });
  assertDoc("item: own valid + inherited unknown key rejected", cardDoc({ items: [ownWithInheritedUnknown({ id: "yes", label: "项" })] }), { count: 0 });
  assertDoc("action: own valid + inherited unknown key rejected", cardDoc({ actions: [ownWithInheritedUnknown({ id: "submit", label: "动作" })] }), { count: 0 });
  assertDoc("submission: own valid + inherited unknown key rejected", withBaseSibling(submittedTarget(ownWithInheritedUnknown({ action: "submit", selectedIds: [], messageId: "m", submittedAt: NOW, sendFailed: false }))), { count: 0 });
  assertDoc("resolved: own valid + inherited unknown key rejected", withBaseSibling(resolvedTarget(ownWithInheritedUnknown({ at: NOW - 1, reason: "withdrawn" }))), { count: 0 });
  if (oracle.available) {
    for (const [name, doc] of [["doc", badDoc], ["card", docWithTargetCard(badCard)]]) {
      assert.equal(oracle.choicesDocSchema.safeParse(doc).success, false, `${name}: real Zod strict for...in sees inherited unknown key`);
    }
  }

  // --- resolved array masquerading with at/reason own props ---
  const fakeResolved = [];
  fakeResolved.at = NOW - 1;
  fakeResolved.reason = "withdrawn";
  fakeResolved.note = "looks valid";
  assertDoc("resolved: array with at/reason/note props rejects whole document (sibling pending must not survive)", withBaseSibling(resolvedTarget(fakeResolved)), { count: 0 });
  if (oracle.available) {
    assert.equal(oracle.choicesDocSchema.safeParse(withBaseSibling(resolvedTarget(fakeResolved))).success, false, "real resolved schema rejects arrays");
  }
  // Other array-as-object attempts are equally invalid for the strict shapes.
  assertDoc("doc: array with named props rejected", Object.assign([], baseDoc()), { count: 0, owner: "agent-1" });

  // --- Object.prototype enumerable pollution is an inherited unknown key ---
  Object.defineProperty(Object.prototype, "r140PollutedUnknown", { value: true, enumerable: true, configurable: true, writable: true });
  try {
    assertDoc("Object.prototype enumerable pollution rejects whole valid doc", baseDoc(), { count: 0 });
    if (oracle.available) {
      assert.equal(oracle.summarizePendingChoices(baseDoc(), NOW, "agent-1").count, 0, "real Zod rejects Object.prototype polluted unknown key");
    }
  } finally {
    delete Object.prototype.r140PollutedUnknown;
  }
  assertDoc("after pollution cleanup valid doc accepted again", baseDoc(), { count: 1, earliest: NOW + 60_000 });

  // --- getter/Proxy read-time dynamic injection of unknown keys ---
  const injectDoc = baseDoc();
  injectingGetter(injectDoc, "agentId", "agent-1");
  assertDoc("doc: getter injects unknown key during read -> rejected after shape reads", injectDoc, { count: 0 });
  const injectCard = injectingGetter(baseCard({ cardId: "target" }), "title", "确认发布");
  assertDoc("card: getter injects unknown key during read -> rejected after shape reads", docWithTargetCard(injectCard), { count: 0 });
  const injectGroup = injectingGetter({ id: "g1", label: "组" }, "label", "组");
  assertDoc("group: getter injects unknown key during read", cardDoc({ groups: [injectGroup] }), { count: 0 });
  const injectItem = injectingGetter({ id: "yes", label: "项" }, "label", "项");
  assertDoc("item: getter injects unknown key during read", cardDoc({ items: [injectItem] }), { count: 0 });
  const injectAction = injectingGetter({ id: "submit", label: "动作" }, "label", "动作");
  assertDoc("action: getter injects unknown key during read", cardDoc({ actions: [injectAction] }), { count: 0 });
  const injectSubmission = injectingGetter({ action: "submit", selectedIds: [], messageId: "m", submittedAt: NOW, sendFailed: false }, "action", "submit");
  assertDoc("submission: getter injects unknown key during read", withBaseSibling(submittedTarget(injectSubmission)), { count: 0 });
  const injectResolved = injectingGetter({ at: NOW - 1, reason: "withdrawn" }, "reason", "withdrawn");
  assertDoc("resolved: getter injects unknown key during read", withBaseSibling(resolvedTarget(injectResolved)), { count: 0 });
  if (oracle.available) {
    for (const [name, doc] of [
      ["doc", injectDoc],
      ["card", docWithTargetCard(injectCard)],
      ["group", cardDoc({ groups: [injectGroup] })],
      ["item", cardDoc({ items: [injectItem] })],
      ["action", cardDoc({ actions: [injectAction] })],
      ["submission", withBaseSibling(submittedTarget(injectSubmission))],
      ["resolved", withBaseSibling(resolvedTarget(injectResolved))],
    ]) {
      assert.equal(oracle.choicesDocSchema.safeParse(doc).success, false, `${name}: real Zod strict for...in sees getter-injected unknown key`);
    }
  }
});

function instrumented(fields, order, log) {
  const object = {};
  // Define in reverse order so insertion order cannot accidentally satisfy the
  // assertion: reads must follow the real choices.ts shape declaration order.
  for (const key of [...order].reverse()) {
    Object.defineProperty(object, key, {
      enumerable: true,
      configurable: true,
      get() {
        log.push(key);
        return fields[key];
      },
    });
  }
  return object;
}

test("R140 r2 R1 single-read shape order: all 7 strict objects read every declared field exactly once in session-workbench declaration order", () => {
  const shapes = [];
  // doc
  {
    const log = [];
    const fields = baseDoc();
    const doc = instrumented(fields, ["version", "agentId", "nextSeq", "archivedAt", "updatedAt", "cards"], log);
    const status = official.pendingUserChoicesStatus(completeAgent("agent-1", { metadata: { [KEY]: doc } }), NOW);
    shapes.push({ name: "choicesDoc", log, expected: ["version", "agentId", "nextSeq", "archivedAt", "updatedAt", "cards"], status, count: 1 });
  }
  // card
  {
    const log = [];
    const fields = baseCard({
      cardId: "target", title: "确认发布", hint: "提示", detail: "详情", mode: "single", allowNote: true,
      notePlaceholder: "占位", noteRequired: false, groups: [{ id: "g1", label: "组" }], items: [{ id: "yes", label: "继续" }],
      actions: [{ id: "submit", label: "提交", kind: "primary", submitsSelections: true }], createdAt: NOW - 60_000, expiresAt: NOW + 60_000,
      submission: null, resolved: null,
    });
    const order = ["cardId", "inputKey", "title", "hint", "detail", "mode", "allowNote", "notePlaceholder", "noteRequired", "groups", "items", "actions", "createdAt", "expiresAt", "submission", "resolved"];
    const card = instrumented(fields, order, log);
    const status = official.pendingUserChoicesStatus(completeAgent("agent-1", { metadata: { [KEY]: baseDoc({ cards: { target: card } }) } }), NOW);
    shapes.push({ name: "storedChoiceCard", log, expected: order, status, count: 1 });
  }
  // group
  {
    const log = [];
    const order = ["id", "label"];
    const group = instrumented({ id: "g1", label: "组" }, order, log);
    const status = official.pendingUserChoicesStatus(completeAgent("agent-1", { metadata: { [KEY]: cardDoc({ groups: [group] }) } }), NOW);
    shapes.push({ name: "choiceGroup", log, expected: order, status, count: 1 });
  }
  // item
  {
    const log = [];
    const order = ["id", "label", "description", "recommended", "detail", "groupId", "defaultChecked"];
    const item = instrumented({ id: "yes", label: "项", description: "说明", recommended: true, detail: "细节", groupId: "g1", defaultChecked: true }, order, log);
    const status = official.pendingUserChoicesStatus(completeAgent("agent-1", { metadata: { [KEY]: cardDoc({ items: [item] }) } }), NOW);
    shapes.push({ name: "choiceItem", log, expected: order, status, count: 1 });
  }
  // action
  {
    const log = [];
    const order = ["id", "label", "kind", "submitsSelections"];
    const action = instrumented({ id: "submit", label: "提交", kind: "primary", submitsSelections: true }, order, log);
    const status = official.pendingUserChoicesStatus(completeAgent("agent-1", { metadata: { [KEY]: cardDoc({ actions: [action] }) } }), NOW);
    shapes.push({ name: "choiceAction", log, expected: order, status, count: 1 });
  }
  // submission
  {
    const log = [];
    const order = ["action", "selectedIds", "note", "messageId", "submittedAt", "sendFailed", "delivery"];
    const submission = instrumented({ action: "submit", selectedIds: ["yes"], note: "说明", messageId: "m1", submittedAt: NOW - 1, sendFailed: false, delivery: "sent" }, order, log);
    const status = official.pendingUserChoicesStatus(completeAgent("agent-1", { metadata: { [KEY]: withBaseSibling(submittedTarget(submission)) } }), NOW);
    shapes.push({ name: "choiceSubmission", log, expected: order, status, count: 1 });
  }
  // resolved
  {
    const log = [];
    const order = ["at", "reason", "note"];
    const resolved = instrumented({ at: NOW - 1, reason: "withdrawn", note: "说明" }, order, log);
    const status = official.pendingUserChoicesStatus(completeAgent("agent-1", { metadata: { [KEY]: withBaseSibling(resolvedTarget(resolved)) } }), NOW);
    shapes.push({ name: "choiceResolved", log, expected: order, status, count: 1 });
  }
  assert.equal(shapes.length, 7, "all 7 strict objects are instrumented");
  for (const { name, log, expected, status, count } of shapes) {
    assert.equal(status.count, count, `${name}: instrumented valid document result`);
    assert.deepEqual(log, expected, `${name}: every declared field read exactly once in shape declaration order`);
  }
});

test("R140 r2 R1 stateful getters: expiresAt/submission/resolved (and cards) returning different values per read cannot create ghost orange; parsed snapshot is the single source", () => {
  const submitted = { action: "submit", selectedIds: ["yes"], messageId: "m-ghost", submittedAt: NOW, sendFailed: true };
  const resolved = { at: NOW - 1, reason: "withdrawn" };
  const withGetter = (card, key, read) => {
    let reads = 0;
    Object.defineProperty(card, key, {
      enumerable: true,
      configurable: true,
      get() { reads += 1; return read(reads); },
    });
    return () => reads;
  };

  // expiresAt: real Zod reads once -> first read expired => not pending. Old
  // validator read again (future) and produced a ghost orange.
  let expiresGhost = baseCard({ cardId: "ghost" });
  let reads = withGetter(expiresGhost, "expiresAt", (n) => (n === 1 ? NOW - 1 : NOW + 60_000));
  assertDoc("expiresAt getter: first read expired then future -> parsed snapshot stays expired (no ghost)", docWithTargetCard(expiresGhost), { count: 0, checkOracle: false });
  assert.equal(reads(), 1, "expiresAt getter read exactly once");
  // Reverse direction: first read future is authoritative -> pending, old code re-read expired and lost it.
  let expiresFuture = baseCard({ cardId: "future" });
  reads = withGetter(expiresFuture, "expiresAt", (n) => (n === 1 ? NOW + 60_000 : NOW - 1));
  assertDoc("expiresAt getter: first read future then expired -> parsed snapshot stays pending", docWithTargetCard(expiresFuture), { count: 1, earliest: NOW + 60_000, checkOracle: false });
  assert.equal(reads(), 1, "expiresAt getter read exactly once (reverse)");

  // submission: first read valid submitted object => not pending for real
  // Zod. Old validator read it twice (valid) then readPending read again null
  // => ghost orange. New snapshot stores non-null submission from first read.
  let subGhost = baseCard({ cardId: "sub-ghost" });
  reads = withGetter(subGhost, "submission", (n) => (n <= 2 ? submitted : null));
  assertDoc("submission getter: submitted on validation reads then null -> snapshot stays submitted (no ghost)", docWithTargetCard(subGhost), { count: 0, checkOracle: false });
  assert.equal(reads(), 1, "submission getter read exactly once");
  // First read null is authoritative even if later reads return submitted.
  let subNull = baseCard({ cardId: "sub-null" });
  reads = withGetter(subNull, "submission", (n) => (n === 1 ? null : submitted));
  assertDoc("submission getter: first read null stays open pending", docWithTargetCard(subNull), { count: 1, earliest: NOW + 60_000, checkOracle: false });
  assert.equal(reads(), 1, "submission getter read exactly once (first null)");

  // resolved: old validator read three times, readPending fourth time null =>
  // ghost orange. New snapshot keeps the first-read resolved object.
  let resGhost = baseCard({ cardId: "res-ghost" });
  reads = withGetter(resGhost, "resolved", (n) => (n <= 3 ? resolved : null));
  assertDoc("resolved getter: resolved on validation reads then null -> snapshot stays resolved (no ghost)", docWithTargetCard(resGhost), { count: 0, checkOracle: false });
  assert.equal(reads(), 1, "resolved getter read exactly once");
  let resNull = baseCard({ cardId: "res-null" });
  reads = withGetter(resNull, "resolved", (n) => (n === 1 ? null : resolved));
  assertDoc("resolved getter: first read null stays open pending", docWithTargetCard(resNull), { count: 1, earliest: NOW + 60_000, checkOracle: false });
  assert.equal(reads(), 1, "resolved getter read exactly once (first null)");

  // doc.cards getter: first read is authoritative valid map even if later
  // reads would return an empty/damaged value.
  let cardsReads = 0;
  const cardsDoc = baseDoc();
  const validCards = cardsDoc.cards;
  Object.defineProperty(cardsDoc, "cards", {
    enumerable: true,
    configurable: true,
    get() { cardsReads += 1; return cardsReads === 1 ? validCards : {}; },
  });
  assertDoc("cards getter: first read valid map then empty -> snapshot keeps pending", cardsDoc, { count: 1, earliest: NOW + 60_000, checkOracle: false });
  assert.equal(cardsReads, 1, "cards getter read exactly once");
});

// ---------------------------------------------------------------------------
// 4. snapshotArray: frozen single-read copies; Node optional Proxy fail-closed.
// ---------------------------------------------------------------------------
test("R140 r2 R1 snapshotArray: array elements are read once into immutable snapshots; Proxy arrays are rejected fail-closed via optional Node detection without any static node:util import", () => {
  // Plain arrays with accessor indices: each index is read exactly once and
  // the captured first value (valid) is what validation/consumption sees.
  const makeStatefulArray = (firstValue) => {
    let reads = 0;
    const arr = [];
    arr.length = 1;
    Object.defineProperty(arr, "0", {
      enumerable: true,
      configurable: true,
      get() { reads += 1; return reads === 1 ? firstValue : "changed-after-first-read"; },
    });
    return { arr, reads: () => reads };
  };
  const groupArray = makeStatefulArray({ id: "g1", label: "组" });
  const itemArray = makeStatefulArray({ id: "yes", label: "项" });
  const actionArray = makeStatefulArray({ id: "submit", label: "提交" });
  const selectedArray = makeStatefulArray("yes");
  const doc = baseDoc({
    cards: {
      base: baseCard({ cardId: "base", groups: groupArray.arr, items: itemArray.arr, actions: actionArray.arr, expiresAt: NOW + 60_000 }),
      target: baseCard({
        cardId: "target", expiresAt: NOW + 1000,
        submission: { action: "submit", selectedIds: selectedArray.arr, messageId: "m", submittedAt: NOW, sendFailed: false },
      }),
    },
  });
  assertDoc("plain accessor arrays: first read per index captured in frozen snapshot", doc, { count: 1, earliest: NOW + 60_000, checkOracle: false });
  assert.equal(groupArray.reads(), 1, "groups[0] read exactly once");
  assert.equal(itemArray.reads(), 1, "items[0] read exactly once");
  assert.equal(actionArray.reads(), 1, "actions[0] read exactly once");
  assert.equal(selectedArray.reads(), 1, "selectedIds[0] read exactly once");

  // Real Node detection is available and rollup-safe: the client parser has
  // no static import of node:util. In Node, any Proxy array fails closed at
  // snapshotArray entry before reading length or elements.
  const proxied = (target) => {
    const reads = {};
    const proxy = new Proxy(target, {
      get(t, property, receiver) {
        if (typeof property === "string") reads[property] = (reads[property] ?? 0) + 1;
        return Reflect.get(t, property, receiver);
      },
    });
    return { proxy, reads };
  };
  const validGroup = { id: "g1", label: "组" };
  const validItem = { id: "yes", label: "项" };
  const validAction = { id: "submit", label: "提交" };
  const cases = [];
  const add = (name, object) => cases.push({ name, object });
  {
    const p = proxied([validGroup]);
    add("groups Proxy array", { doc: cardDoc({ groups: p.proxy }), reads: p.reads });
  }
  {
    const p = proxied([validItem]);
    add("items Proxy array", { doc: cardDoc({ items: p.proxy }), reads: p.reads });
  }
  {
    const p = proxied([validAction]);
    add("actions Proxy array", { doc: cardDoc({ actions: p.proxy }), reads: p.reads });
  }
  {
    const p = proxied(["yes"]);
    add("selectedIds Proxy array", { doc: withBaseSibling(submittedTarget({ action: "submit", selectedIds: p.proxy, messageId: "m", submittedAt: NOW, sendFailed: false })), reads: p.reads });
  }
  for (const { name, object } of cases) {
    assertDoc(`${name}: rejected fail-closed by optional Node Proxy detection`, object.doc, { count: 0, checkOracle: false });
    assert.equal(object.reads.length, undefined, `${name}: not even .length is read before fail-closed`);
    assert.equal(object.reads["0"], undefined, `${name}: no element index is read from a Proxy array`);
  }

  // A stateful Proxy that changes its reported length/elements on successive
  // reads is likewise rejected closed; it can never certify a phantom card.
  let lengthReads = 0;
  const statefulTarget = [validItem];
  const stateful = new Proxy(statefulTarget, {
    get(t, property, receiver) {
      if (property === "length") {
        lengthReads += 1;
        return lengthReads === 1 ? t.length : 0;
      }
      if (property === "0") return "not-a-valid-item";
      return Reflect.get(t, property, receiver);
    },
  });
  assertDoc("stateful length-changing items Proxy rejected fail-closed", cardDoc({ items: stateful }), { count: 0, checkOracle: false });
  assert.equal(lengthReads, 0, "stateful Proxy length trap never called");
  const staticSource = readFileSync(new URL("../client/official-agent-state.ts", import.meta.url), "utf8");
  assert.equal(/^\s*import[^\n]*["']node:util["']/m.test(staticSource), false, "client-bundled parser has no static node:util import");
  assert.equal(/^\s*import[^\n]*["']node:/m.test(staticSource), false, "client-bundled parser has no static node:* import");
});

// ---------------------------------------------------------------------------
// 5. Seeded differential fuzz against the real session-workbench oracle.
// ---------------------------------------------------------------------------
test("R140 r2 R1 real cross-repo oracle differential: seeded valid/mutated choices documents match real session-workbench v0.7.4 + zod@4.6.7 across full snapshot and light summary", () => {
  if (!oracle.available) {
    console.log(`[R140 r2 oracle] fuzz differential not run: ${oracle.reason}. All deterministic R1 r2 counterexample suites above ran and asserted explicit expectations.`);
    return;
  }
  let seed = 0x242140;
  const rand = () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n) => Math.floor(rand() * n);
  const pick = (list) => list[int(list.length)];
  const owner = "agent-fuzz";
  const atom = (max, { trim = false, min = 1 } = {}) => {
    const alphabet = ["a", "Z", "0", "中", "😀", "é", " ", "_", "-", "\uD800"];
    let text = "";
    const target = Math.max(min, Math.min(max, 1 + int(Math.min(max, 18))));
    while (true) {
      const next = text + pick(alphabet);
      const candidate = trim ? ` ${next} ` : next;
      const cp = Array.from(candidate.trim()).length;
      if (cp > max) break;
      text = next;
      if (Array.from(text.trim()).length >= target) break;
    }
    return trim ? ` ${text} ` : text;
  };
  const safeId = (prefix) => `${prefix}${int(1000)}`;
  const randomGroup = () => ({ id: safeId("g"), label: atom(80, { trim: true }) });
  const randomItem = () => {
    const item = { id: safeId("i"), label: atom(160, { trim: true }) };
    if (rand() < 0.5) item.description = atom(300, { trim: true, min: 0 });
    if (rand() < 0.4) item.recommended = rand() < 0.5;
    if (rand() < 0.4) item.detail = atom(600, { trim: true, min: 0 });
    if (rand() < 0.4) item.groupId = safeId("g");
    if (rand() < 0.4) item.defaultChecked = rand() < 0.5;
    return item;
  };
  const randomAction = () => {
    const action = { id: pick(["submit", "confirm", "defer", "a_b1"]), label: atom(40, { trim: true }) };
    if (rand() < 0.6) action.kind = pick(["primary", "secondary", "danger"]);
    if (rand() < 0.6) action.submitsSelections = rand() < 0.5;
    return action;
  };
  const randomCard = (index) => {
    const card = {
      cardId: atom(64, { min: 1 }),
      inputKey: atom(8000, { min: 1 }),
      title: atom(120, { min: 1 }),
      groups: Array.from({ length: int(3) }, randomGroup),
      items: Array.from({ length: int(3) }, randomItem),
      actions: Array.from({ length: 1 + int(3) }, randomAction),
      createdAt: NOW - int(100_000),
      expiresAt: pick([NOW - 5000, NOW, NOW + 1, NOW + 1000, NOW + 60_000, NOW + 120_000]),
      submission: null,
      resolved: null,
    };
    if (rand() < 0.7) card.mode = pick(["multi", "single", "text"]);
    if (rand() < 0.7) card.allowNote = rand() < 0.5;
    if (rand() < 0.4) card.hint = atom(300, { min: 0 });
    if (rand() < 0.4) card.detail = atom(2000, { min: 0 });
    if (rand() < 0.4) card.notePlaceholder = atom(200, { min: 0 });
    if (rand() < 0.4) card.noteRequired = rand() < 0.5;
    if (rand() < 0.25) {
      const submission = { action: atom(32, { min: 1 }), selectedIds: Array.from({ length: int(3) }, () => atom(32, { min: 1 })), messageId: atom(256, { min: 1 }), submittedAt: NOW - int(1000), sendFailed: rand() < 0.5 };
      if (rand() < 0.4) submission.note = atom(4000, { min: 1 });
      if (rand() < 0.5) {
        submission.delivery = pick(["pending", "sent", "failed"]);
        submission.sendFailed = submission.delivery === "failed";
      }
      card.submission = submission;
    }
    if (rand() < 0.25) {
      card.resolved = { at: NOW - int(1000), reason: pick(["answered_in_chat", "withdrawn", "superseded"]) };
      if (rand() < 0.4) card.resolved.note = atom(300, { min: 1 });
    }
    return { key: `card-${index}`, card };
  };
  const makeValid = (iteration) => {
    const cards = {
      "pending-base": baseCard({ cardId: "pending-base", expiresAt: NOW + 60_000, title: atom(120, { min: 1 }) }),
    };
    const count = 1 + int(3);
    for (let i = 0; i < count; i += 1) {
      const { key, card } = randomCard(i);
      cards[key] = card;
    }
    return {
      version: 1,
      agentId: owner,
      nextSeq: 1 + int(1000),
      archivedAt: rand() < 0.05 ? NOW - 1 : null,
      updatedAt: NOW - int(100_000),
      cards,
    };
  };
  const mutations = [
    ["none", () => {}],
    ["doc extra key", (doc) => { doc.extra = true; }],
    ["wrong version", (doc) => { doc.version = pick([0, 2, "1", null]); }],
    ["missing updatedAt", (doc) => { delete doc.updatedAt; }],
    ["nextSeq unsafe", (doc) => { doc.nextSeq = Number.MAX_SAFE_INTEGER + 1; }],
    ["cards Date instance", (doc) => { const d = new Date(); d["pending-base"] = baseCard(); doc.cards = d; }],
    ["cards symbol key", (doc) => { doc.cards[Symbol("late")] = baseCard(); }],
    ["cards extra unknown card", (doc) => { doc.cards.invalid = { ...baseCard(), unknownKey: 1 }; }],
    ["card title 121 emoji", (doc) => { doc.cards["pending-base"].title = "😀".repeat(121); }],
    ["card expiresAt string", (doc) => { doc.cards["pending-base"].expiresAt = "tomorrow"; }],
    ["card mode invalid", (doc) => { doc.cards["pending-base"].mode = "other"; }],
    ["card allowNote string", (doc) => { doc.cards["pending-base"].allowNote = "yes"; }],
    ["delivery mismatch", (doc) => { doc.cards["pending-base"].submission = { action: "submit", selectedIds: [], messageId: "m", submittedAt: NOW, sendFailed: true, delivery: "sent" }; }],
    ["resolved array", (doc) => { const arr = []; arr.at = NOW; arr.reason = "withdrawn"; doc.cards["pending-base"].resolved = arr; }],
    ["group label blank", (doc) => { doc.cards["pending-base"].groups = [{ id: "g1", label: "   " }]; }],
    ["item extra key", (doc) => { doc.cards["pending-base"].items = [{ id: "i1", label: "项", extra: 1 }]; }],
    ["action label 41", (doc) => { doc.cards["pending-base"].actions = [{ id: "submit", label: "😀".repeat(41) }]; }],
    ["inherited unknown on card", (doc) => { doc.cards.inherited = Object.assign(Object.create({ unknown: true }), baseCard({ cardId: "inherited" })); }],
    ["inherited known on card", (doc) => { doc.cards.inherited = Object.create(baseCard({ cardId: "inherited" })); }],
    ["selectedId 33 emoji", (doc) => { doc.cards["pending-base"].submission = { action: "submit", selectedIds: ["😀".repeat(33)], messageId: "m", submittedAt: NOW, sendFailed: false }; }],
  ];
  let checked = 0;
  for (let iteration = 0; iteration < 700; iteration += 1) {
    const doc = makeValid(iteration);
    const [mutationName, mutate] = iteration < mutations.length * 10
      ? mutations[iteration % mutations.length]
      : pick(mutations);
    mutate(doc);
    const label = `fuzz#${iteration} (${mutationName})`;
    const actual = fullStatus(owner, doc, NOW);
    const expected = oracle.summarizePendingChoices(doc, NOW, owner);
    assert.deepEqual(
      { pending: actual.pending, count: actual.count, earliestExpiresAt: actual.earliestExpiresAt },
      { pending: expected.count > 0, count: expected.count, earliestExpiresAt: expected.earliestExpiresAt },
      `${label}: full-snapshot status vs real session-workbench v${oracle.version}`,
    );
    const row = lightRow(owner, doc);
    const allOpen = oracle.summarizePendingChoices(doc, -1, owner);
    if (allOpen.count === 0) {
      assert.equal(row.pendingChoices, undefined, `${label}: light summary absent when oracle reports no open cards`);
    } else {
      assert.ok(row.pendingChoices, `${label}: light summary present for oracle open cards`);
      assert.equal(row.pendingChoices.expiresAt.length, allOpen.count, `${label}: light summary count`);
      assert.equal(Math.min(...row.pendingChoices.expiresAt), allOpen.earliestExpiresAt, `${label}: light summary earliest`);
    }
    checked += 1;
  }
  assert.equal(checked, 700, "all seeded oracle differential cases executed");
  console.log(`[R140 r2 oracle] ${checked} seeded valid/mutated cases matched REAL session-workbench v${oracle.version} + zod ${oracle.zodVersion}`);
});
