/**
 * r3 precision blockers (family-pc e3a943f6 final review on 18520b99):
 *  - R147-04: >64 KiB UTF-8 QA document fails closed on complete + light paths
 *             using descriptor-only safe serialized-byte measurement (never
 *             JSON.stringify(rawDoc), zero getter / Proxy traps); ===65536 accepted.
 *  - R147-05: invalid awaiting.expiresAt (float / negative / unsafe int) is
 *             rejected identically on complete and light paths.
 *  - R147-06: >40 potentially actionable topics fail closed identically on
 *             complete and light paths (canonical 31-item oracle still accepted).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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
const byId = (id) => structuredClone(fixture.vectors.find((vector) => vector.id === id).raw);
const jsonBytes = (value) => Buffer.byteLength(JSON.stringify(value), "utf8");

function complete(raw, id = AGENT) {
  return { id, status: "running", updatedAt: iso(NOW), archivedAt: null, metadata: raw === null ? {} : { [QA_KEY]: raw } };
}
function light(raw, updatedAt = iso(NOW)) {
  return {
    ref: { kind: "agent", key: JSON.stringify(["h1", AGENT]), hostId: "h1", id: AGENT },
    hostId: "h1", workspace: { kind: "workspace", key: JSON.stringify(["h1", "w1"]), hostId: "h1", id: "w1" }, parentAgent: null,
    id: AGENT, workspaceId: "w1", provider: "dsh", status: "running", backgroundWork: { count: 0 }, background: false,
    createdAt: iso(NOW - 600_000), updatedAt, lastActivityAt: updatedAt, title: "r3", cwd: "/work", model: null, currentModeId: null,
    thinkingOptionId: null, requiresAttention: false, attentionReason: null, parentAgentId: null, labels: {}, metadata: raw === null ? {} : { [QA_KEY]: raw },
  };
}
function wireOf(raw) {
  return JSON.parse(sessionModel.encodeSessionGroup(light(raw)).title);
}
function assertInvalidEverywhere(raw, label) {
  assert.equal(qa.projectQaReview(raw, AGENT, NOW), null, `${label}: canonical projection null`);
  const agent = complete(raw);
  assert.equal(official.hasWorkbenchReview(agent, NOW), false, `${label}: complete never promotes`);
  assert.deepEqual({ ...official.workbenchReviewStatus(agent, NOW) }, EMPTY, `${label}: complete status empty`);
  assert.equal(official.earliestWorkbenchReviewExpiresAt(agent, NOW), null, `${label}: no expiry timer`);
  assert.equal(qa.summarizeWorkbenchReview(light(raw)), null, `${label}: light projection invalid too`);
  const wire = wireOf(raw);
  assert.equal(wire.workbenchReview, undefined, `${label}: wire carries no summary`);
  assert.equal(wire.pendingChoices, undefined, `${label}: never leaks/falls back to legacy pendingChoices`);
  const row = sessionModel.decodeSessionSnapshot(JSON.stringify(wire));
  assert.ok(row, `${label}: row stays usable`);
  assert.equal(row.workbenchReview, undefined, `${label}: decoded rows has no summary`);
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([row], null, null, NOW)[0]), "running", `${label}: light row stays official running`);
}
function assertValidEverywhere(raw, expected, label) {
  assert.deepEqual({ ...qa.projectQaReview(raw, AGENT, NOW) }, expected, `${label}: canonical projection exact`);
  const agent = complete(raw);
  const { alertRevision: _ignored, ...expectedStatus } = expected;
  assert.deepEqual({ ...official.workbenchReviewStatus(agent, NOW) }, expectedStatus, `${label}: complete status exact`);
  assert.equal(official.hasWorkbenchReview(agent, NOW), expected.actionable, `${label}: complete promotion`);
  const summary = qa.summarizeWorkbenchReview(light(raw));
  assert.ok(summary, `${label}: light summary emitted`);
  assert.equal(summary.source, "qa-v1");
  assert.deepEqual({ ...qa.workbenchReviewStatusFromSummary(summary, NOW) }, expectedStatus, `${label}: light summary evaluates same`);
  const wire = wireOf(raw);
  assert.ok(wire.workbenchReview, `${label}: encoded wire carries summary`);
  assert.equal(wire.pendingChoices, undefined, `${label}: new key suppresses legacy wire`);
  const row = sessionModel.decodeSessionSnapshot(JSON.stringify(wire));
  assert.equal(row.workbenchReviewStatus, undefined, `${label}: valid wire never invalid`);
  assert.ok(row.workbenchReview, `${label}: decoded row carries summary`);
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([row], null, null, NOW)[0]), expected.actionable ? "needs_confirm" : "running", `${label}: light promotion parity`);
}

function paddedDoc(targetBytes, fill = "x") {
  const raw = byId("orange-1");
  // R145 r2 strict topics: only the 13 schema keys are allowed. title is an allowed string carrier.
  raw.topics["qa-1"].title = "";
  const base = jsonBytes(raw);
  const remaining = targetBytes - base;
  assert.ok(remaining >= 0, `base document (${base}B) fits target ${targetBytes}`);
  let padding;
  if (fill === "x") padding = "x".repeat(remaining);
  else {
    const width = Buffer.byteLength(fill, "utf8");
    const count = Math.floor(remaining / width);
    padding = fill.repeat(count) + "x".repeat(remaining - count * width);
  }
  raw.topics["qa-1"].title = padding;
  assert.equal(jsonBytes(raw), targetBytes, "fixture reaches exact UTF-8 JSON byte target");
  return raw;
}

test("R147-04: QA doc UTF-8 budget 65536 accepted, 65537 and 73,309 rejected identically on complete + light/wire; never invokes getters/Proxy during byte accounting", () => {
  const original = qa.projectQaReview(byId("orange-1"), AGENT, NOW);
  assert.ok(original && original.actionable);
  const exact = paddedDoc(65536);
  assert.equal(jsonBytes(exact), 65536);
  assertValidEverywhere(exact, original, "exact 65536B ASCII padding");
  const oneOver = paddedDoc(65537);
  assertInvalidEverywhere(oneOver, "65537B one byte over");
  const raw = byId("orange-1");
  raw.topics["qa-1"].title = "x".repeat(70 * 1024);
  assert.ok(jsonBytes(raw) > 70000, `70KiB padding document is oversized (${jsonBytes(raw)}B)`);
  assertInvalidEverywhere(raw, "70KiB padding oversized");
  // Multi-byte UTF-8 exact boundary (CJK 3 bytes + ASCII remainder) accepted; one more ASCII byte rejected.
  const cjkExact = paddedDoc(65536, "界");
  assert.equal(jsonBytes(cjkExact), 65536);
  assertValidEverywhere(cjkExact, original, "exact 65536B with multi-byte UTF-8 padding");
  const cjkOver = paddedDoc(65537, "界");
  assertInvalidEverywhere(cjkOver, "65537B with multi-byte UTF-8 padding");

  // Oversized accessor/Proxy payloads are rejected by descriptor validation with zero execution/traps.
  let touched = 0;
  const getterDoc = byId("orange-1");
  Object.defineProperty(getterDoc.topics["qa-1"], "title", { enumerable: true, configurable: true, get() { touched += 1; return "x".repeat(70 * 1024); } });
  assert.equal(qa.projectQaReview(getterDoc, AGENT, NOW), null, "getter-bearing oversized topic rejected without measuring through getter");
  assert.equal(qa.summarizeWorkbenchReview(light(getterDoc)), null);
  const getterWire = wireOf(getterDoc);
  assert.equal(getterWire.workbenchReview, undefined);
  assert.equal(getterWire.pendingChoices, undefined);
  assert.equal(touched, 0, "byte accounting never invokes getter");
  let proxyTraps = 0;
  const proxyTopic = new Proxy(byId("orange-1").topics["qa-1"], {
    get() { proxyTraps += 1; throw new Error("proxy get"); },
    ownKeys() { proxyTraps += 1; throw new Error("proxy ownKeys"); },
    getOwnPropertyDescriptor() { proxyTraps += 1; throw new Error("proxy descriptor"); },
    getPrototypeOf() { proxyTraps += 1; throw new Error("proxy proto"); },
  });
  const proxyDoc = byId("orange-1");
  proxyDoc.topics["qa-1"] = proxyTopic;
  assert.equal(qa.projectQaReview(proxyDoc, AGENT, NOW), null);
  assert.equal(qa.summarizeWorkbenchReview(light(proxyDoc)), null);
  assert.equal(touched, 0);
  assert.equal(proxyTraps, 0, "byte accounting never triggers Proxy traps");
});

test("R147-05: invalid awaiting.expiresAt (float / negative / unsafe integer) fails closed identically on complete + light summary/wire; valid safe integer still accepts", () => {
  // Sanity: the canonical pending topic keeps exact parity with a valid safe-integer expiry.
  const valid = byId("orange-1");
  valid.topics["qa-1"].unreadAssistant = true;
  valid.topics["qa-1"].awaiting.expiresAt = NOW + 1000;
  assertValidEverywhere(valid, { actionable: true, pendingCount: 1, unreadCount: 0, actionableCount: 1, earliestExpiresAt: NOW + 1000, alertRevision: 1 }, "safe integer expiry");

  for (const [name, badExpiry] of [
    ["fractional NOW+1000.5", NOW + 1000.5],
    ["negative -5", -5],
    ["unsafe MAX_SAFE_INTEGER+100", Number.MAX_SAFE_INTEGER + 100],
    ["positive infinity", Number.POSITIVE_INFINITY],
    ["NaN", Number.NaN],
  ]) {
    const raw = byId("orange-1");
    // Pending + unread orange: before r3 the complete path promoted it while the light summary became invalid.
    raw.topics["qa-1"].unreadAssistant = true;
    raw.topics["qa-1"].awaiting.expiresAt = badExpiry;
    assertInvalidEverywhere(raw, `invalid expiresAt ${name}`);
  }
});

function actionableTopicsDoc(count, mode) {
  const topics = {};
  for (let index = 1; index <= count; index += 1) {
    const id = `qa-${index}`;
    const pending = mode === "pending" || (mode === "mixed" && index <= 30);
    const unread = mode === "blue" || (mode === "mixed" && index > 30) || (mode === "pending" && false);
    topics[id] = {
      topicId: id, seq: index, title: `主题 ${index}`, createdAt: NOW - 5000 + index, updatedAt: NOW - 1000,
      settledAt: pending || unread ? null : NOW - 500, revision: 1, unreadAssistant: unread,
      awaiting: pending ? { cardIds: [`c-${index}`], expiresAt: NOW + 60_000 + index } : null,
      turnCount: 1, turnIds: [`turn-${index}`], lastAssistantTurnId: unread ? `turn-${index}` : null, cardBindings: [],
    };
  }
  return {
    version: 1, agentId: AGENT, revision: 2, nextSeq: count, archivedAt: null, updatedAt: NOW - 1000,
    // Envelope-valid stored review (counts within 40). Consumer projection derives live state from topics.
    review: { alertRevision: 2, pendingCount: 1, unreadCount: 0, actionableCount: 1, earliestExpiresAt: NOW + 60_001, items: [{ topicId: "qa-1", unreadAssistant: false, awaitingExpiresAt: NOW + 60_001 }] },
    topics,
  };
}

test("R147-06: 40 actionable topics accepted; 41 pending / 41 unread / 30 pending+11 unread all fail closed identically on complete + light paths; canonical 31 still passes", () => {
  const fortyPending = actionableTopicsDoc(40, "pending");
  assertValidEverywhere(fortyPending, { actionable: true, pendingCount: 40, unreadCount: 0, actionableCount: 40, earliestExpiresAt: NOW + 60_001, alertRevision: 2 }, "40 awaiting topics boundary accepted");
  const fortyBlue = actionableTopicsDoc(40, "blue");
  assertValidEverywhere(fortyBlue, { actionable: true, pendingCount: 0, unreadCount: 40, actionableCount: 40, earliestExpiresAt: null, alertRevision: 2 }, "40 unread topics boundary accepted");

  assertInvalidEverywhere(actionableTopicsDoc(41, "pending"), "41 awaiting actionable topics");
  assertInvalidEverywhere(actionableTopicsDoc(41, "blue"), "41 unread actionable topics");
  const mixedOver = actionableTopicsDoc(41, "mixed");
  assert.equal(Object.values(mixedOver.topics).filter((topic) => topic.awaiting !== null).length, 30);
  assert.equal(Object.values(mixedOver.topics).filter((topic) => topic.awaiting === null && topic.unreadAssistant).length, 11);
  assertInvalidEverywhere(mixedOver, "30 pending + 11 unread actionable topics");

  // Canonical oracle tolerance remains: 31 active awaiting topics (maxActiveTopics violation) still projects actionable 31.
  const canonical31 = byId("too-many-active-topics");
  assertValidEverywhere(canonical31, { actionable: true, pendingCount: 31, unreadCount: 0, actionableCount: 31, earliestExpiresAt: NOW + 60_000, alertRevision: 1 }, "canonical too-many-active-topics 31 preserved");
});

test("R147-04 toJSON guard: byte accounting is pure RFC8259 UTF-8 math with ZERO native JSON.stringify calls; Object/Array/String/Number/Boolean.prototype.toJSON getter pollution is never invoked and cannot bypass the 64 KiB rejection", () => {
  const modulePath = new URL("../client/session-workbench-qa.ts", import.meta.url);
  const source = readFileSync(modulePath, "utf8");
  assert.equal(source.includes("JSON.stringify"), false, "production module contains zero native JSON.stringify calls (including primitive leaves)");
  assert.equal(source.includes("JSON.rawJSON"), false);
  assert.equal(source.includes("toJSON"), false, "production module never reads/sets/calls toJSON");

  const valid = byId("orange-1");
  const over = paddedDoc(65537);
  // Build all fixture wrappers BEFORE instrumenting/altering global serialization and prototypes.
  const validLight = light(valid);
  const overLight = light(over);
  const overAgent = complete(over);
  const originalStringify = JSON.stringify;
  let stringifyCalls = 0;
  JSON.stringify = function guardedStringify(...args) {
    stringifyCalls += 1;
    return originalStringify.apply(this, args);
  };
  try {
    let projected;
    let summary;
    let invalidProjected;
    let invalidSummary;
    assert.doesNotThrow(() => {
      projected = qa.projectQaReview(valid, AGENT, NOW);
      summary = qa.summarizeWorkbenchReview(validLight);
      invalidProjected = qa.projectQaReview(over, AGENT, NOW);
      invalidSummary = qa.summarizeWorkbenchReview(overLight);
    });
    assert.ok(projected && projected.actionable, "clean valid doc still projects");
    assert.ok(summary, "clean valid doc still summarizes");
    assert.equal(invalidProjected, null, "65537B remains rejected while native JSON.stringify is instrumented");
    assert.equal(invalidSummary, null);
  } finally {
    JSON.stringify = originalStringify;
  }
  assert.equal(stringifyCalls, 0, "byte guard must never call native JSON.stringify, not even for primitive strings/numbers/keys");

  // In-process pollution after module evaluation: getters are never invoked; global prototype guard fails closed.
  const prototypes = [Object.prototype, Array.prototype, String.prototype, Number.prototype, Boolean.prototype];
  let getterCalls = 0;
  const previous = prototypes.map((proto) => Object.getOwnPropertyDescriptor(proto, "toJSON"));
  try {
    for (const proto of prototypes) {
      Object.defineProperty(proto, "toJSON", {
        enumerable: false,
        configurable: true,
        get() { getterCalls += 1; return () => "ok"; },
      });
    }
    assert.equal(qa.projectQaReview(valid, AGENT, NOW), null, "polluted prototypes fail closed even for otherwise valid doc");
    assert.equal(qa.summarizeWorkbenchReview(validLight), null);
    assert.equal(qa.projectQaReview(over, AGENT, NOW), null, "oversized doc cannot be bypassed to 'ok'");
    assert.equal(qa.summarizeWorkbenchReview(overLight), null);
    assert.equal(official.hasWorkbenchReview(overAgent, NOW), false);
    assert.equal(getterCalls, 0, "inherited toJSON getters were never invoked");
  } finally {
    prototypes.forEach((proto, index) => {
      if (previous[index]) Object.defineProperty(proto, "toJSON", previous[index]);
      else delete proto.toJSON;
    });
  }
  assert.equal(getterCalls, 0);
  assert.ok(qa.projectQaReview(valid, AGENT, NOW), "clean prototypes work again after cleanup");

  // Fresh process: pollute BEFORE the module captures its prototype baseline, so the
  // baseline itself contains these getters. Pure RFC8259 byte math still accepts the
  // valid doc, rejects 65537B, and never invokes any toJSON getter (native stringify would).
  const childSource = `
    import { readFileSync } from "node:fs";
    import { fileURLToPath } from "node:url";
    const fixture = JSON.parse(readFileSync(fileURLToPath(${JSON.stringify(new URL("./fixtures/qa-canonical-vectors.json", import.meta.url).href)}), "utf8"));
    const raw = structuredClone(fixture.vectors.find((v) => v.id === "orange-1").raw);
    const over = structuredClone(raw);
    over.topics["qa-1"].title = "x".repeat(70 * 1024);
    let getterCalls = 0;
    const prototypes = [Object.prototype, Array.prototype, String.prototype, Number.prototype, Boolean.prototype];
    for (const proto of prototypes) {
      Object.defineProperty(proto, "toJSON", { enumerable: false, configurable: true, get() { getterCalls += 1; return () => "ok"; } });
    }
    const qa = await import(${JSON.stringify(modulePath.href)});
    const validResult = qa.projectQaReview(raw, "agent-canonical", ${NOW});
    const overResult = qa.projectQaReview(over, "agent-canonical", ${NOW});
    const summaryOver = qa.summarizeWorkbenchReview({ id: "agent-canonical", status: "running", archivedAt: null, metadata: { "session-workbench-qa": over } });
    for (const proto of prototypes) delete proto.toJSON;
    process.stdout.write(JSON.stringify({ validOk: validResult !== null && validResult.actionable === true, overRejected: overResult === null, summaryOverNull: summaryOver === null, getterCalls }));
  `;
  const child = spawnSync(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", childSource], { encoding: "utf8", cwd: process.cwd(), timeout: 30000 });
  assert.equal(child.status, 0, `fresh-process toJSON guard child failed: ${child.stderr}`);
  const result = JSON.parse(child.stdout.trim());
  assert.deepEqual(result, { validOk: true, overRejected: true, summaryOverNull: true, getterCalls: 0 }, "pre-existing non-enumerable toJSON pollution on all prototypes: zero calls + valid accepted + oversized rejected both paths");
});

test("R147-04 RFC8259 escaping precision: pure byte accumulator matches native clean-Prototype UTF-8 length for quotes/backslash/control escapes/emoji/lone surrogates and exponent numbers at exact 65536 accepted vs 65537 rejected", () => {
  const prefix = "\"\\\b\t\n\f\r\u0000\u001f/\u007f\u0080\u07ff\u2028\u2029é界😀\ud800A\udc00B";
  const encodedPrefixBytes = Buffer.byteLength(JSON.stringify(prefix), "utf8") - 2;
  // Sanity: the probe really covers JSON short escapes, \\u00xx, raw 1/2/3/4-byte UTF-8 and lone-surrogate escapes.
  assert.ok(JSON.stringify(prefix).includes("\\ud800") && JSON.stringify(prefix).includes("\\udc00"));
  function build(target) {
    const raw = byId("orange-1");
    const topic = raw.topics["qa-1"];
    topic.title = "";
    // turnIds is a present schema key whose values the consumer envelope only shape-checks; use it as the number probe carrier.
    topic.turnIds = [-0, 0.5, -12.75, 1e21, 1e-7, -1.25e-8, Number.MAX_SAFE_INTEGER];
    const base = jsonBytes(raw);
    const remaining = target - base;
    const count = Math.floor(remaining / encodedPrefixBytes);
    topic.title = prefix.repeat(count) + "x".repeat(remaining - count * encodedPrefixBytes);
    assert.equal(jsonBytes(raw), target, `native UTF-8 oracle agrees target ${target}`);
    return raw;
  }
  const original = qa.projectQaReview(byId("orange-1"), AGENT, NOW);
  assertValidEverywhere(build(65536), original, "exact 65536B with full RFC8259 escape/UTF-8 probe");
  assertInvalidEverywhere(build(65537), "65537B with full RFC8259 escape/UTF-8 probe");
});
