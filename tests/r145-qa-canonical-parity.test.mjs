/**
 * R145 ↔ R147 cross-repo parity lock.
 *
 * Real authority: session-workbench feat/r145-qa-v3-panel @
 *   166c0a3d0ac4beae3f9dc37399666921cb4eb440
 *   shared/qa-contract.ts#projectQaReview + tests/fixtures/qa-canonical-vectors.json
 *
 * The fixture is copied byte-for-byte from that commit; its sha256 digest locks
 * the payload. Our descriptor-only mirror must match projectQaReview on all
 * 17 vectors × every time boundary = 34/34 semantic cases, including the real
 * oracle's envelope-only validation (emoji title 49 / 31 active topics still
 * project from topics; archived/invalid/Proxy return null) and live derivation
 * from topics at arbitrary `now` rather than trusting stored review.items.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as qa from "../client/session-workbench-qa.ts";
import * as official from "../client/official-agent-state.ts";
import * as sessionModel from "../client/session-model.ts";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/qa-canonical-vectors.json", import.meta.url), "utf8"));
const EXPECTED_AGENT = "agent-canonical";
const NOW = 1_800_000_000_000;
const QA_KEY = "session-workbench-qa";
const iso = (ms) => new Date(ms).toISOString();
function lightAgent(metadata, updatedAt = iso(NOW)) {
  return {
    ref: { kind: "agent", key: JSON.stringify(["h1", "agent-canonical"]), hostId: "h1", id: "agent-canonical" },
    hostId: "h1", workspace: { kind: "workspace", key: JSON.stringify(["h1", "w1"]), hostId: "h1", id: "w1" }, parentAgent: null,
    id: "agent-canonical", workspaceId: "w1", provider: "dsh", status: "running", backgroundWork: { count: 0 }, background: false,
    createdAt: iso(NOW - 600_000), updatedAt, lastActivityAt: updatedAt, title: "canonical", cwd: "/work", model: null, currentModeId: null,
    thinkingOptionId: null, requiresAttention: false, attentionReason: null, parentAgentId: null, labels: {}, metadata,
  };
}
function proxied(raw) {
  return new Proxy(raw, {
    get() { throw new Error("proxy get trap"); },
    ownKeys() { throw new Error("proxy ownKeys trap"); },
    getOwnPropertyDescriptor() { throw new Error("proxy descriptor trap"); },
    getPrototypeOf() { throw new Error("proxy proto trap"); },
  });
}
const expectedStatus = (expected) => expected === null || !expected.actionable
  ? { actionable: false, pendingCount: 0, unreadCount: 0, actionableCount: 0, earliestExpiresAt: null }
  : { actionable: true, pendingCount: expected.pendingCount, unreadCount: expected.unreadCount, actionableCount: expected.actionableCount, earliestExpiresAt: expected.earliestExpiresAt };

test("R145 canonical parity: real fixture digest + 34/34 exact projectQaReview matches across complete, status, light summary/wire/decode/decorate (Proxy/getter fail-closed zero traps)", () => {
  const { digest, ...payload } = fixture;
  assert.equal(`sha256:${createHash("sha256").update(JSON.stringify(payload), "utf8").digest("hex")}`, digest, "copied upstream canonical fixture digest matches its payload");
  assert.equal(fixture.schemaVersion, 1);
  assert.equal(fixture.qaMetadataKey, QA_KEY);
  assert.equal(fixture.vectors.length, 17);
  assert.equal(fixture.vectors.reduce((sum, vector) => sum + vector.cases.length, 0), 34);
  let checked = 0;
  for (const vector of fixture.vectors) {
    for (const item of vector.cases) {
      checked += 1;
      const raw = vector.proxy ? proxied(structuredClone(vector.raw)) : structuredClone(vector.raw);
      let actual = null;
      assert.doesNotThrow(() => { actual = qa.projectQaReview(raw, EXPECTED_AGENT, item.now); }, `${vector.id}@${item.now}: never throws`);
      assert.deepEqual(actual, item.expected, `${vector.id}@${item.now}: exact projectQaReview oracle parity incl alertRevision`);

      // Complete-snapshot path consumes the same projection.
      const hasQaKey = vector.raw !== null;
      const metadata = hasQaKey ? { [QA_KEY]: raw } : {};
      const complete = { id: EXPECTED_AGENT, status: "running", updatedAt: iso(NOW), archivedAt: null, metadata };
      assert.deepEqual({ ...official.workbenchReviewStatus(complete, item.now) }, expectedStatus(item.expected), `${vector.id}@${item.now}: complete status parity`);
      assert.equal(official.hasWorkbenchReview(complete, item.now), Boolean(item.expected?.actionable), `${vector.id}@${item.now}: complete promotion parity`);

      // Light projection is derived from topics live fields and round-trips without widening/narrowing.
      const light = lightAgent(metadata, iso(item.now));
      const summary = qa.summarizeWorkbenchReview(light);
      if (item.expected === null) {
        assert.equal(summary, null, `${vector.id}@${item.now}: rejected/archived/proxy/absent doc never emits a summary`);
      } else {
        assert.ok(summary, `${vector.id}@${item.now}: valid envelope projects a summary`);
        assert.equal(summary.source, "qa-v1");
        assert.deepEqual({ ...qa.workbenchReviewStatusFromSummary(summary, item.now) }, expectedStatus(item.expected), `${vector.id}@${item.now}: light summary evaluation parity`);
      }
      const wire = JSON.parse(sessionModel.encodeSessionGroup(light).title);
      assert.equal(Object.prototype.hasOwnProperty.call(wire, "workbenchReview"), item.expected !== null, `${vector.id}@${item.now}: wire carries workbenchReview only for non-null oracle results`);
      assert.equal(wire.pendingChoices, undefined, `${vector.id}@${item.now}: new QA key present (even corrupt/archived) never leaks legacy choices`);
      const row = sessionModel.decodeSessionSnapshot(JSON.stringify(wire));
      assert.ok(row, `${vector.id}@${item.now}: row remains usable`);
      assert.equal(row.workbenchReviewStatus, undefined, `${vector.id}@${item.now}: encoder never emits an invalid sentinel`);
      assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([row], null, null, item.now)[0]),
        item.expected?.actionable ? "needs_input" : "running", `${vector.id}@${item.now}: light promotion parity`);
    }
  }
  assert.equal(checked, 34, "17 canonical vectors × all 34 time/edge cases");
});

test("R145 drift probes: live topics derivation beats stale/mismatched review.items; relaxed private-schema topic violations remain accepted; archived fails closed in complete + wire", () => {
  const byId = new Map(fixture.vectors.map((vector) => [vector.id, vector.raw]));
  // malformed-review-counts: envelope arithmetic mismatch -> null, never promotes.
  const malformed = byId.get("malformed-review-counts");
  assert.equal(qa.projectQaReview(malformed, EXPECTED_AGENT, NOW), null);
  assert.equal(official.hasWorkbenchReview({ id: EXPECTED_AGENT, status: "running", updatedAt: iso(NOW), archivedAt: null, metadata: { [QA_KEY]: malformed } }, NOW), false);

  // emoji-title-49-over-limit / too-many-active-topics: real projectQaReview validates only envelope+review, then derives from topics.
  const emoji49 = byId.get("emoji-title-49-over-limit");
  assert.equal([...emoji49.topics["qa-1"].title].length, 49);
  assert.deepEqual({ ...qa.projectQaReview(emoji49, EXPECTED_AGENT, NOW) }, { actionable: true, pendingCount: 1, unreadCount: 0, actionableCount: 1, earliestExpiresAt: NOW + 60_000, alertRevision: 1 });
  const tooMany = byId.get("too-many-active-topics");
  assert.equal(Object.keys(tooMany.topics).length, 31);
  assert.deepEqual({ ...qa.projectQaReview(tooMany, EXPECTED_AGENT, NOW) }, { actionable: true, pendingCount: 31, unreadCount: 0, actionableCount: 31, earliestExpiresAt: NOW + 60_000, alertRevision: 1 });
  assert.deepEqual({ ...qa.workbenchReviewStatusFromSummary(qa.summarizeWorkbenchReview(lightAgent({ [QA_KEY]: tooMany })), NOW) }, { actionable: true, pendingCount: 31, unreadCount: 0, actionableCount: 31, earliestExpiresAt: NOW + 60_000 });

  // topic.revision above maxTopicSeq + duplicate cardBindings.cardId: private full-schema invalid, consumer projection unchanged.
  const relaxed = structuredClone(byId.get("mixed-orange-blue"));
  relaxed.topics["qa-1"].revision = Number.MAX_SAFE_INTEGER;
  relaxed.topics["qa-1"].cardBindings = [
    { cardId: "c-1", callId: "call-a", turnId: "turn-1", attachedAt: NOW - 3000 },
    { cardId: "c-1", callId: "call-b", turnId: "turn-1", attachedAt: NOW - 2000 },
  ];
  assert.deepEqual(qa.projectQaReview(relaxed, EXPECTED_AGENT, NOW), qa.projectQaReview(byId.get("mixed-orange-blue"), EXPECTED_AGENT, NOW), "consumer oracle ignores topic.revision/cardBindings private-schema limits");
  assert.equal(new Set(relaxed.topics["qa-1"].cardBindings.map((binding) => binding.cardId)).size, 1);

  // Archived: projectQaReview returns null (not authoritative empty); encoder omits the summary and suppresses legacy choices.
  const archived = structuredClone(byId.get("archived"));
  const archivedMeta = { [QA_KEY]: archived, "session-workbench-choices": { version: 1, agentId: EXPECTED_AGENT, nextSeq: 1, archivedAt: null, updatedAt: NOW, cards: {} } };
  assert.equal(qa.projectQaReview(archived, EXPECTED_AGENT, NOW), null);
  assert.equal(qa.summarizeWorkbenchReview(lightAgent(archivedMeta)), null);
  const archivedWire = JSON.parse(sessionModel.encodeSessionGroup(lightAgent(archivedMeta)).title);
  assert.equal(archivedWire.workbenchReview, undefined);
  assert.equal(archivedWire.pendingChoices, undefined);

  // Envelope-valid review that disagrees with topics: live topics win for both complete and light paths.
  const mismatched = structuredClone(byId.get("empty-doc"));
  mismatched.topics = structuredClone(byId.get("mixed-orange-blue").topics);
  assert.equal(mismatched.review.actionableCount, 0, "stored review is internally valid arithmetic but stale versus topics");
  assert.deepEqual({ ...qa.projectQaReview(mismatched, EXPECTED_AGENT, NOW) }, { actionable: true, pendingCount: 2, unreadCount: 1, actionableCount: 3, earliestExpiresAt: NOW + 120_000, alertRevision: 3 });
  const complete = { id: EXPECTED_AGENT, status: "running", updatedAt: iso(NOW), archivedAt: null, metadata: { [QA_KEY]: mismatched } };
  assert.deepEqual({ ...official.workbenchReviewStatus(complete, NOW) }, { actionable: true, pendingCount: 2, unreadCount: 1, actionableCount: 3, earliestExpiresAt: NOW + 120_000 });
  const light = lightAgent({ [QA_KEY]: mismatched });
  assert.deepEqual({ ...qa.workbenchReviewStatusFromSummary(qa.summarizeWorkbenchReview(light), NOW) }, { actionable: true, pendingCount: 2, unreadCount: 1, actionableCount: 3, earliestExpiresAt: NOW + 120_000 });
  // Mirror case: envelope-valid stale positive review but topics are all quiet -> non-null zero, never promotes.
  const quiet = structuredClone(byId.get("blue-1"));
  quiet.review = { alertRevision: 7, pendingCount: 0, unreadCount: 0, actionableCount: 0, earliestExpiresAt: null, items: [] };
  quiet.topics["qa-2"].unreadAssistant = false;
  quiet.topics["qa-2"].lastAssistantTurnId = null;
  quiet.topics["qa-2"].settledAt = NOW - 1;
  assert.deepEqual({ ...qa.projectQaReview(quiet, EXPECTED_AGENT, NOW) }, { actionable: false, pendingCount: 0, unreadCount: 0, actionableCount: 0, earliestExpiresAt: null, alertRevision: 7 });
  assert.equal(official.hasWorkbenchReview({ id: EXPECTED_AGENT, status: "running", updatedAt: iso(NOW), archivedAt: null, metadata: { [QA_KEY]: quiet } }, NOW), false);
});
