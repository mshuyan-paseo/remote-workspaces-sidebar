/**
 * R145 r2 (ffd733b3) strict topics envelope regression for R145R2-01.
 * Real reviewTopicsEnvelopeIsWellFormed requires a plain topics record with
 * exactly the 13 qaTopicSchema keys per topic + exact awaiting/cardBindings
 * shapes; this mirror additionally hardens awaiting.cardIds to 1..8 unique
 * legal card ids while keeping descriptor-only zero-getter/zero-Proxy reads.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as qa from "../client/session-workbench-qa.ts";
import * as official from "../client/official-agent-state.ts";
import * as sessionModel from "../client/session-model.ts";

const NOW = 1_800_000_000_000;
const AGENT = "agent-canonical";
const QA_KEY = "session-workbench-qa";
const iso = (ms) => new Date(ms).toISOString();
const EMPTY = { actionable: false, pendingCount: 0, unreadCount: 0, actionableCount: 0, earliestExpiresAt: null };
const fixture = JSON.parse(readFileSync(new URL("./fixtures/qa-canonical-vectors.json", import.meta.url), "utf8"));
const TOKEN_KEYS = ["topicId", "seq", "title", "createdAt", "updatedAt", "settledAt", "revision", "unreadAssistant", "awaiting", "turnCount", "turnIds", "lastAssistantTurnId", "cardBindings"];
const baseRaw = () => structuredClone(fixture.vectors.find((vector) => vector.id === "orange-1").raw);
const getTopic = (raw) => raw.topics["qa-1"];
const wireOf = (raw) => JSON.parse(sessionModel.encodeSessionGroup({
  ref: { kind: "agent", key: JSON.stringify(["h1", AGENT]), hostId: "h1", id: AGENT },
  hostId: "h1", workspace: { kind: "workspace", key: JSON.stringify(["h1", "w1"]), hostId: "h1", id: "w1" }, parentAgent: null,
  id: AGENT, workspaceId: "w1", provider: "dsh", status: "running", backgroundWork: { count: 0 }, background: false,
  createdAt: iso(NOW - 600_000), updatedAt: iso(NOW), lastActivityAt: iso(NOW), title: "r4", cwd: "/work", model: null, currentModeId: null,
  thinkingOptionId: null, requiresAttention: false, attentionReason: null, parentAgentId: null, labels: {}, metadata: { [QA_KEY]: raw },
}).title);

function assertInvalid(raw, label, wire = true) {
  assert.equal(qa.projectQaReview(raw, AGENT, NOW), null, `${label}: canonical projection null`);
  const complete = { id: AGENT, status: "running", updatedAt: iso(NOW), archivedAt: null, metadata: { [QA_KEY]: raw } };
  assert.equal(official.hasWorkbenchReview(complete, NOW), false, `${label}: complete never promotes`);
  assert.deepEqual({ ...official.workbenchReviewStatus(complete, NOW) }, EMPTY, `${label}: complete status empty`);
  const light = { id: AGENT, status: "running", archivedAt: null, metadata: { [QA_KEY]: raw } };
  assert.equal(qa.summarizeWorkbenchReview(light), null, `${label}: light summary null`);
  if (wire) {
    const wireObj = wireOf(raw);
    assert.equal(wireObj.workbenchReview, undefined, `${label}: wire carries no workbenchReview`);
    assert.equal(wireObj.pendingChoices, undefined, `${label}: never falls back to legacy pendingChoices`);
  }
}
function assertValid(raw, expected, label) {
  assert.deepEqual({ ...qa.projectQaReview(raw, AGENT, NOW) }, expected, `${label}: projection exact`);
  const complete = { id: AGENT, status: "running", updatedAt: iso(NOW), archivedAt: null, metadata: { [QA_KEY]: raw } };
  const { alertRevision: _ar, ...status } = expected;
  assert.deepEqual({ ...official.workbenchReviewStatus(complete, NOW) }, status, `${label}: complete status exact`);
  const summary = qa.summarizeWorkbenchReview({ id: AGENT, status: "running", archivedAt: null, metadata: { [QA_KEY]: raw } });
  assert.ok(summary, `${label}: light summary emitted`);
  assert.deepEqual({ ...qa.workbenchReviewStatusFromSummary(summary, NOW) }, status, `${label}: light summary parity`);
  const wire = wireOf(raw);
  assert.equal(wire.pendingChoices, undefined);
  const row = sessionModel.decodeSessionSnapshot(JSON.stringify(wire));
  assert.equal(row.workbenchReviewStatus, undefined);
  assert.ok(row.workbenchReview);
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([row], null, null, NOW)[0]), "needs_confirm", `${label}: light promotion`);
}

test("R145R2-01 topics mapping: plain record only ([]/[topic]/null/string/custom proto rejected), keys qa-N, all 13 topic keys required, no unknown private field, topicId===key, Symbol/hidden/accessor zero side effects", () => {
  const baseline = baseRaw();
  assert.deepEqual(Object.keys(getTopic(baseline)).sort(), [...TOKEN_KEYS].sort(), "canonical baseline carries exactly the 13 real qaTopicSchema keys");
  assertValid(baseline, { actionable: true, pendingCount: 1, unreadCount: 0, actionableCount: 1, earliestExpiresAt: NOW + 60_000, alertRevision: 1 }, "canonical orange-1 baseline valid");

  for (const [name, topics] of [["null", null], ["string", "abc"], ["number", 0], ["boolean", true], ["empty array", []], ["array [topic]", [getTopic(baseRaw())]]]) {
    const raw = baseRaw();
    raw.topics = topics;
    assertInvalid(raw, `topics ${name}`, name !== "boolean" && typeof topics !== "undefined");
  }
  assertInvalid(Object.assign(baseRaw(), { topics: Object.assign(Object.create({ inheritedTopic: getTopic(baseRaw()) }), { "qa-1": getTopic(baseRaw()) }) }), "topics custom prototype with inherited key", false);
  { const raw = baseRaw(); const hostile = structuredClone(raw.topics); hostile[Symbol("hidden")] = structuredClone(getTopic(baseRaw())); raw.topics = hostile; assertInvalid(raw, "topics own Symbol key", false); }
  { const raw = baseRaw(); Object.defineProperty(raw.topics, "hidden", { value: getTopic(baseRaw()), enumerable: false, configurable: true }); assertInvalid(raw, "topics hidden non-enumerable key", false); }
  { const raw = baseRaw(); raw.topics = { evil: getTopic(baseRaw()) }; assertInvalid(raw, "topics root key not qa-N"); }
  { const raw = baseRaw(); getTopic(raw).topicId = "qa-2"; assertInvalid(raw, "topic.topicId !== key"); }
  { const raw = baseRaw(); const topic = getTopic(raw); raw.topics = { ...raw.topics, "qa-2": { ...topic, topicId: "qa-1" } }; assertInvalid(raw, "second map key mismatches topicId"); }
  for (const key of TOKEN_KEYS) {
    const raw = baseRaw();
    delete getTopic(raw)[key];
    assertInvalid(raw, `topic missing required key ${key}`, key !== "unreadAssistant" && key !== "awaiting");
  }
  for (const key of ["evil", "padding", "body", "messages", "titleExtra", "__proto__"]) {
    const raw = baseRaw();
    if (key === "__proto__") Object.defineProperty(getTopic(raw), key, { value: "x", enumerable: true, configurable: true, writable: true });
    else getTopic(raw)[key] = "x";
    assertInvalid(raw, `topic unknown private field ${key}`, key !== "__proto__");
  }
  { const raw = baseRaw(); raw.topics = { "qa-1": [getTopic(raw)] }; assertInvalid(raw, "topic value is array", false); }
  { const raw = baseRaw(); Object.setPrototypeOf(getTopic(raw), { inheritedPrivate: true }); assertInvalid(raw, "topic custom prototype", false); }
  { const raw = baseRaw(); getTopic(raw)[Symbol("topicSymbol")] = 1; assertInvalid(raw, "topic own Symbol key", false); }
  { const raw = baseRaw(); Object.defineProperty(getTopic(raw), "hidden", { value: 1, enumerable: false, configurable: true }); assertInvalid(raw, "topic hidden non-enumerable key", false); }
  let hits = 0;
  { const raw = baseRaw(); const topic = getTopic(raw); delete topic.title; Object.defineProperty(topic, "title", { enumerable: true, configurable: true, get() { hits += 1; return "getter"; } }); assertInvalid(raw, "topic title accessor rejected zero execution", false); }
  { const raw = baseRaw(); const awaiting = getTopic(raw).awaiting; Object.defineProperty(awaiting, "cardIds", { enumerable: true, configurable: true, get() { hits += 1; return ["c-1"]; } }); assertInvalid(raw, "awaiting.cardIds accessor rejected zero execution", false); }
  assert.equal(hits, 0, "topics structural validation never invokes accessors");
});

test("R145R2-01 awaiting: null or exact {cardIds,expiresAt}; cardIds 1..8 unique legal c-N card ids accepted, empty/9/duplicate/illegal/non-array rejected; expiresAt safeNonNegInt; unknown/missing keys rejected", () => {
  const expected = { actionable: true, pendingCount: 1, unreadCount: 0, actionableCount: 1, earliestExpiresAt: NOW + 60_000, alertRevision: 1 };
  const baseWith = (awaiting) => { const raw = baseRaw(); getTopic(raw).awaiting = awaiting; return raw; };
  assertValid(baseWith(null), { actionable: true, pendingCount: 0, unreadCount: 1, actionableCount: 1, earliestExpiresAt: null, alertRevision: 1 }, "awaiting null -> blue unread");
  assertValid(baseWith({ cardIds: ["c-1"], expiresAt: NOW + 60_000 }), expected, "1 valid cardId lower bound");
  const eight = Array.from({ length: 8 }, (_, i) => `c-${i + 1}`);
  assertValid(baseWith({ cardIds: eight, expiresAt: NOW + 60_000 }), expected, "8 unique valid cardIds upper bound");
  assertValid(baseWith({ cardIds: ["c-1", "c-999999999"], expiresAt: NOW }), { actionable: true, pendingCount: 0, unreadCount: 1, actionableCount: 1, earliestExpiresAt: null, alertRevision: 1 }, "awaiting.expiresAt === now is valid safeNonNegInt (not pending at NOW -> unread)");

  const invalidCases = [
    ["cardIds string", { cardIds: "not-an-array", expiresAt: NOW + 60_000 }],
    ["cardIds object", { cardIds: {}, expiresAt: NOW + 60_000 }],
    ["cardIds null", { cardIds: null, expiresAt: NOW + 60_000 }],
    ["cardIds empty", { cardIds: [], expiresAt: NOW + 60_000 }],
    ["cardIds 9", { cardIds: Array.from({ length: 9 }, (_, i) => `c-${i + 1}`), expiresAt: NOW + 60_000 }],
    ["cardIds duplicate", { cardIds: ["c-1", "c-1"], expiresAt: NOW + 60_000 }],
    ["cardIds invalid text", { cardIds: ["bad"], expiresAt: NOW + 60_000 }],
    ["cardIds c-0", { cardIds: ["c-0"], expiresAt: NOW + 60_000 }],
    ["cardIds c-01", { cardIds: ["c-01"], expiresAt: NOW + 60_000 }],
    ["cardIds too many digits", { cardIds: ["c-1234567890"], expiresAt: NOW + 60_000 }],
    ["cardIds number", { cardIds: [1], expiresAt: NOW + 60_000 }],
    ["missing cardIds", { expiresAt: NOW + 60_000 }],
    ["missing expiresAt", { cardIds: ["c-1"] }],
    ["unknown awaiting key", { cardIds: ["c-1"], expiresAt: NOW + 60_000, evil: 1 }],
    ["expiresAt float", { cardIds: ["c-1"], expiresAt: NOW + 0.5 }],
    ["expiresAt negative", { cardIds: ["c-1"], expiresAt: -1 }],
    ["expiresAt unsafe integer", { cardIds: ["c-1"], expiresAt: Number.MAX_SAFE_INTEGER + 1 }],
    ["awaiting array", ["c-1"]],
    ["awaiting string", "c-1"],
  ];
  for (const [name, awaiting] of invalidCases) assertInvalid(baseWith(awaiting), `awaiting ${name}`);
  const hole = { cardIds: ["c-1", "c-2"], expiresAt: NOW + 60_000 };
  delete hole.cardIds[1];
  assertInvalid(baseWith(hole), "awaiting.cardIds sparse hole");
  const custom = Object.assign(Object.create({ inherited: true }), { cardIds: ["c-1"], expiresAt: NOW + 60_000 });
  assertInvalid(baseWith(custom), "awaiting custom prototype", false);
});

test("R145R2-01 cardBindings: must be array of plain objects with exactly cardId/callId/turnId/attachedAt (missing/unknown/null/non-array rejected); 64 valid entries and duplicate existing cardId/callId shapes stay accepted like real consumer", () => {
  const expected = { actionable: true, pendingCount: 1, unreadCount: 0, actionableCount: 1, earliestExpiresAt: NOW + 60_000, alertRevision: 1 };
  const baseWith = (bindings) => { const raw = baseRaw(); getTopic(raw).cardBindings = bindings; return raw; };
  const binding = (i = 1, over = {}) => ({ cardId: `c-${i}`, callId: `call-${i}`, turnId: `turn-${i}`, attachedAt: NOW - 1000 + i, ...over });
  assertValid(baseWith([]), expected, "empty cardBindings valid");
  assertValid(baseWith([binding()]), expected, "single complete binding valid");
  const duplicateShape = [binding(1, { callId: "call-a" }), binding(1, { callId: "call-b" })];
  assertValid(baseWith(duplicateShape), expected, "duplicate cardId binding values are tolerated by real envelope shape check");
  assertValid(baseWith(Array.from({ length: 64 }, (_, i) => binding(i + 1))), expected, "64 schema-max bindings within size accepted");

  for (const [name, bindings] of [
    ["string", "not-an-array"], ["object", {}], ["null", null], ["number", 3],
    ["one null", [null]], ["one string", ["binding"]], ["one array", [[]]], ["one nested object missing", [{}]],
    ["one extra evil", [{ ...binding(), evil: 1 }]],
  ]) assertInvalid(baseWith(bindings), `cardBindings ${name}`);
  for (const key of ["cardId", "callId", "turnId", "attachedAt"]) {
    const incomplete = binding();
    delete incomplete[key];
    assertInvalid(baseWith([incomplete]), `cardBindings missing ${key}`);
  }
  assertInvalid(baseWith([binding(), null, binding(2)]), "cardBindings null middle entry");
  { const hole = [binding(), binding(2)]; delete hole[0]; assertInvalid(baseWith(hole), "cardBindings sparse hole"); }
  { const raw = baseWith([binding()]); const list = getTopic(raw).cardBindings; Object.setPrototypeOf(list, { inherited: true }); assertInvalid(raw, "cardBindings custom prototype", false); }
  { const raw = baseWith([binding()]); Object.defineProperty(getTopic(raw).cardBindings[0], "hidden", { value: 1, enumerable: false, configurable: true }); assertInvalid(raw, "binding hidden non-enumerable key", false); }
  { const raw = baseWith([binding()]); getTopic(raw).cardBindings[0][Symbol("bindingSymbol")] = 1; assertInvalid(raw, "binding own Symbol key", false); }
  let hits = 0;
  { const raw = baseWith([binding()]); Object.defineProperty(getTopic(raw).cardBindings[0], "attachedAt", { enumerable: true, configurable: true, get() { hits += 1; return NOW; } }); assertInvalid(raw, "binding accessor zero execution", false); }
  assert.equal(hits, 0);
});
