/**
 * R147 — unified authoritative sidebar review contract:
 *   metadata["session-workbench-qa"] v1 (strict QA review) with hard priority over
 *   legacy metadata["session-workbench-choices"] + legacy R122
 *   metadata["session-workbench-qa-answers"].
 *
 * Also locks the unified orange label 待查看 / green label 有新结果, the compact
 * light wire summary (source + sanitized items only), fail-closed malformed
 * summaries and the single directory expiry timer across complete + light.
 */
import assert from "node:assert/strict";
import { types as utilTypes } from "node:util";
import { test } from "node:test";
import * as qa from "../client/session-workbench-qa.ts";
import * as official from "../client/official-agent-state.ts";
import * as sessionModel from "../client/session-model.ts";
import * as treeModel from "../client/tree-model.ts";

const NOW = Date.parse("2026-12-26T12:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString();
const QA_KEY = "session-workbench-qa";
const CHOICES_KEY = "session-workbench-choices";
const ANSWERS_KEY = "session-workbench-qa-answers";
const refKey = (hostId, id) => JSON.stringify([hostId, id]);
const agentRef = (hostId, id) => ({ kind: "agent", key: refKey(hostId, id), hostId, id });
const wsRef = (hostId, id) => ({ kind: "workspace", key: refKey(hostId, id), hostId, id });

function qaItem(topicId, over = {}) {
  return { topicId, unreadAssistant: false, awaitingExpiresAt: null, ...over };
}
function safeData(target, key, fallback) {
  if (!target || typeof target !== "object" || utilTypes.isProxy(target)) return fallback;
  const descriptor = Object.getOwnPropertyDescriptor(target, key);
  if (!descriptor || !("value" in descriptor) || descriptor.get !== undefined || descriptor.set !== undefined) return fallback;
  return descriptor.value;
}
function buildTopicsFromReview(review) {
  if (!review || typeof review !== "object" || utilTypes.isProxy(review)) return {};
  const items = safeData(review, "items", []);
  if (!Array.isArray(items) || utilTypes.isProxy(items)) return {};
  const topics = {};
  for (let index = 0; index < items.length; index += 1) {
    const item = safeData(items, String(index), undefined);
    if (!item || typeof item !== "object" || utilTypes.isProxy(item)) continue;
    const topicId = safeData(item, "topicId", `qa-${index + 1}`);
    if (typeof topicId !== "string" || topicId.length === 0 || topicId === "__proto__") continue;
    if (Object.prototype.hasOwnProperty.call(topics, topicId)) continue;
    const unread = safeData(item, "unreadAssistant", false) === true;
    const awaitingRaw = safeData(item, "awaitingExpiresAt", null);
    const awaiting = typeof awaitingRaw === "number" && Number.isFinite(awaitingRaw) && awaitingRaw > (NOW - 1000)
      ? { cardIds: [`c-${index + 1}`], expiresAt: awaitingRaw }
      : null;
    topics[topicId] = {
      topicId,
      seq: index + 1,
      title: `问答主题 ${index + 1}`,
      createdAt: NOW - 5000 + index,
      updatedAt: NOW - 1000,
      settledAt: unread || awaiting !== null ? null : NOW - 500,
      revision: 1,
      unreadAssistant: unread,
      awaiting,
      turnCount: 1,
      turnIds: [`turn-${index + 1}`],
      lastAssistantTurnId: unread ? `turn-${index + 1}` : null,
      cardBindings: [],
    };
  }
  return topics;
}
function qaReview(over = {}) {
  const items = Array.isArray(over.items) && !utilTypes.isProxy(over.items) ? over.items : [];
  let pendingCount = 0;
  let unreadCount = 0;
  let earliestExpiresAt = null;
  for (let index = 0; index < items.length; index += 1) {
    const item = safeData(items, String(index), undefined);
    if (!item || typeof item !== "object" || utilTypes.isProxy(item)) continue;
    const awaiting = safeData(item, "awaitingExpiresAt", undefined);
    const unread = safeData(item, "unreadAssistant", undefined);
    if (typeof awaiting === "number" && Number.isFinite(awaiting) && awaiting > (NOW - 1000)) {
      pendingCount += 1;
      if (earliestExpiresAt === null || awaiting < earliestExpiresAt) earliestExpiresAt = awaiting;
    } else if (unread === true) {
      unreadCount += 1;
    }
  }
  return {
    alertRevision: 3,
    pendingCount,
    unreadCount,
    actionableCount: pendingCount + unreadCount,
    earliestExpiresAt,
    items,
    ...over,
    pendingCount: Object.prototype.hasOwnProperty.call(over, "pendingCount") ? over.pendingCount : pendingCount,
    unreadCount: Object.prototype.hasOwnProperty.call(over, "unreadCount") ? over.unreadCount : unreadCount,
    actionableCount: Object.prototype.hasOwnProperty.call(over, "actionableCount") ? over.actionableCount : pendingCount + unreadCount,
    earliestExpiresAt: Object.prototype.hasOwnProperty.call(over, "earliestExpiresAt") ? over.earliestExpiresAt : earliestExpiresAt,
  };
}
function qaDoc(over = {}, agentId = "a1") {
  const review = Object.prototype.hasOwnProperty.call(over, "review") ? over.review : qaReview();
  const topics = Object.prototype.hasOwnProperty.call(over, "topics") ? over.topics : buildTopicsFromReview(review);
  return {
    version: 1,
    agentId,
    revision: 2,
    nextSeq: 4,
    archivedAt: null,
    updatedAt: NOW - 1000,
    review,
    topics,
    ...over,
  };
}
function withQa(docValue, extra = {}) {
  return { [QA_KEY]: docValue, ...extra };
}

function legacyCard(over = {}) {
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
function legacyChoicesDoc(over = {}, agentId = "a1") {
  return {
    version: 1,
    agentId,
    nextSeq: 2,
    archivedAt: null,
    updatedAt: NOW - 60_000,
    cards: { "card-1": legacyCard() },
    ...over,
  };
}
function legacyAnswer(id, over = {}) {
  return {
    answerId: id,
    question: `问题 ${id}`,
    answer: `回答 ${id}`,
    read: false,
    readAt: null,
    createdAt: NOW - 2000,
    updatedAt: NOW - 1000,
    ...over,
  };
}
function legacyAnswersDoc(items, over = {}, agentId = "a1") {
  return { version: 1, agentId, seq: Object.keys(items).length, order: Object.keys(items), items, ...over };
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
    status: "running",
    backgroundWork: { count: 0 },
    background: false,
    createdAt: iso(NOW - 600_000),
    updatedAt: iso(NOW),
    lastActivityAt: iso(NOW),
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
function toRows(agents) {
  return agents.map((agent) => {
    const group = sessionModel.encodeSessionGroup(agent);
    const row = sessionModel.decodeSessionSnapshot(group.title);
    assert.ok(row, `encoded ${agent.id} decodes`);
    return row;
  });
}

const flush = async (rounds = 8) => {
  for (let i = 0; i < rounds; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

function createFakeClock(start) {
  let now = start;
  let nextId = 0;
  const pending = new Map();
  return {
    now: () => now,
    scheduler: {
      setTimeout(callback, delayMs) {
        nextId += 1;
        pending.set(nextId, { callback, delayMs });
        return nextId;
      },
      clearTimeout(handle) {
        pending.delete(handle);
      },
    },
    advance(ms) { now += ms; },
    pendingDelays() { return [...pending.values()].map((task) => task.delayMs); },
    pendingCount() { return pending.size; },
    async runNext() {
      const next = pending.entries().next().value;
      if (!next) throw new Error("no pending timer");
      const [id, task] = next;
      pending.delete(id);
      await task.callback();
      await flush();
      return task.delayMs;
    },
  };
}
function createFakeHost(serverId, initialAgents) {
  const current = initialAgents.map((agent) => ({ ...agent }));
  let activeObserver = null;
  let released = 0;
  return {
    released: () => released,
    pushUpsert(agent) { activeObserver?.update({ type: "agent_update", payload: { kind: "upsert", agent, subscriptionId: "sub" } }); },
    api: {
      agents: {
        list: async (options = {}) => {
          const entries = current.map((agent) => ({ agent, project: null }));
          const pageInfo = { hasMore: false, nextCursor: null, prevCursor: null, totalCount: entries.length };
          if (!options.subscribe) return { requestId: "page", entries, pageInfo };
          const subscription = {
            subscriptionId: "sub-1",
            subscribe(observer) {
              activeObserver = observer;
              observer.snapshot({ requestId: "snap", subscriptionId: "sub-1", entries, pageInfo });
              return () => { if (activeObserver === observer) activeObserver = null; };
            },
            release: async () => { released += 1; activeObserver = null; },
          };
          return { requestId: "snap", subscriptionId: "sub-1", entries, pageInfo, subscription };
        },
      },
    },
  };
}

// ---------------------------------------------------------------------------
// R147.1 unified contract, strict fields and live recomputation
// ---------------------------------------------------------------------------
test("R147 QA v1: review is recomputed live at any now — awaiting wins while active, then unreadAssistant takes over; actionable = pending + unread; earliest is min active awaiting", () => {
  const topic = (topicId, seq, unreadAssistant, expiresAt) => ({
    topicId, seq, title: `主题 ${seq}`, createdAt: NOW - 5000 + seq, updatedAt: NOW - 1000,
    settledAt: unreadAssistant || expiresAt !== null ? null : NOW - 500, revision: 1, unreadAssistant,
    awaiting: expiresAt === null ? null : { cardIds: [`c-${seq}`], expiresAt },
    turnCount: 1, turnIds: [`turn-${seq}`], lastAssistantTurnId: unreadAssistant ? `turn-${seq}` : null, cardBindings: [],
  });
  const doc = qaDoc({
    updatedAt: NOW - 1000,
    topics: {
      "qa-1": topic("qa-1", 1, true, NOW + 1000),
      "qa-2": topic("qa-2", 2, false, NOW + 3000),
      "qa-3": topic("qa-3", 3, true, null),
      "qa-4": topic("qa-4", 4, false, null),
    },
    review: qaReview({
      // R145 oracle: the envelope-valid review is the snapshot at updatedAt; live counts are derived from topics at any now.
      items: [
        qaItem("qa-1", { unreadAssistant: true, awaitingExpiresAt: NOW + 1000 }),
        qaItem("qa-2", { unreadAssistant: false, awaitingExpiresAt: NOW + 3000 }),
        qaItem("qa-3", { unreadAssistant: true, awaitingExpiresAt: null }),
      ],
    }),
  });
  const agent = completeAgent("a1", { metadata: withQa(doc) });

  const atStart = official.workbenchReviewStatus(agent, NOW);
  assert.deepEqual({ ...atStart }, { actionable: true, pendingCount: 2, unreadCount: 1, actionableCount: 3, earliestExpiresAt: NOW + 1000 });

  const atFirst = official.workbenchReviewStatus(agent, NOW + 1000);
  assert.deepEqual({ ...atFirst }, { actionable: true, pendingCount: 1, unreadCount: 2, actionableCount: 3, earliestExpiresAt: NOW + 3000 },
    "at the boundary qa-1 is no longer pending but its unreadAssistant keeps it as unread");
  assert.equal(official.hasWorkbenchReview(agent, NOW + 1000), true);

  const atSecond = official.workbenchReviewStatus(agent, NOW + 3000);
  assert.deepEqual({ ...atSecond }, { actionable: true, pendingCount: 0, unreadCount: 2, actionableCount: 2, earliestExpiresAt: null },
    "expired qa-2 has no unread flag and drops out; pure unread items never arm an expiry");
  assert.equal(official.hasWorkbenchReview(agent, NOW + 3000), true);
  assert.equal(official.earliestWorkbenchReviewExpiresAt(agent, NOW + 3000), null);
  assert.equal(official.hasWorkbenchReview(agent, NOW + 1_000_000), true, "pure blue unread remains actionable forever until read");

  const onlyPending = completeAgent("a1", { metadata: withQa(qaDoc({ review: qaReview({ items: [qaItem("qa-1", { unreadAssistant: false, awaitingExpiresAt: NOW + 50 })] }) })) });
  assert.equal(official.hasWorkbenchReview(onlyPending, NOW), true);
  assert.equal(official.earliestWorkbenchReviewExpiresAt(onlyPending, NOW), NOW + 50);
  assert.equal(official.hasWorkbenchReview(onlyPending, NOW + 50), false, "expired awaiting without unread restores the official bucket");
  assert.equal(official.earliestWorkbenchReviewExpiresAt(onlyPending, NOW + 50), null);

  const pureBlue = completeAgent("a1", { metadata: withQa(qaDoc({ review: qaReview({ items: [qaItem("qa-7", { unreadAssistant: true })] }) })) });
  assert.equal(official.hasWorkbenchReview(pureBlue, NOW), true);
  assert.equal(official.earliestWorkbenchReviewExpiresAt(pureBlue, NOW), null, "pure blue unread never schedules an expiry timer");

  const empty = completeAgent("a1", { metadata: withQa(qaDoc({ review: qaReview({ items: [] }) })) });
  assert.equal(official.hasWorkbenchReview(empty, NOW), false, "valid empty review is authoritative no-todo");
  assert.equal(official.workbenchReviewStatus(empty, NOW).actionableCount, 0);
});

test("R147 QA v1: top-level strict fields — version/agentId/revision/nextSeq/archivedAt/updatedAt/review/topics are all required and bounded", () => {
  const valid = completeAgent("a1", { metadata: withQa(qaDoc({ review: qaReview({ items: [qaItem("qa-1", { unreadAssistant: true })] }) })) });
  assert.equal(official.hasWorkbenchReview(valid, NOW), true, "baseline valid doc promotes");
  assert.ok(qa.workbenchReviewStatus(valid, NOW).actionable, "session-workbench-qa owns the evaluator");
  assert.equal(sessionModel.hasWorkbenchReview, official.hasWorkbenchReview, "session-model re-exports the same predicate");
  assert.equal(sessionModel.SESSION_WORKBENCH_QA_METADATA_KEY, QA_KEY);
  assert.equal(sessionModel.SESSION_WORKBENCH_QA_ANSWERS_METADATA_KEY, ANSWERS_KEY);

  let topicsGetterTouched = 0;
  const invalidTop = [
    ["unknown top-level key", { ...qaDoc(), extra: true }],
    ["__proto__ own key from JSON", JSON.parse('{"version":1,"agentId":"a1","revision":1,"nextSeq":0,"archivedAt":null,"updatedAt":1,"review":{"alertRevision":0,"pendingCount":0,"unreadCount":0,"actionableCount":0,"earliestExpiresAt":null,"items":[]},"topics":[],"__proto__":{"polluted":true}}')],
    ["version 2", qaDoc({ version: 2 })],
    ["version string", qaDoc({ version: "1" })],
    ["agentId wrong owner", qaDoc({ agentId: "someone-else" })],
    ["agentId empty", qaDoc({ agentId: "" })],
    ["agentId non-string", qaDoc({ agentId: 7 })],
    ["revision negative", qaDoc({ revision: -1 })],
    ["revision float", qaDoc({ revision: 1.5 })],
    ["revision unsafe", qaDoc({ revision: Number.MAX_SAFE_INTEGER + 1 })],
    ["revision string", qaDoc({ revision: "2" })],
    ["nextSeq negative", qaDoc({ nextSeq: -1 })],
    ["nextSeq above 999999999", qaDoc({ nextSeq: 1_000_000_000 })],
    ["nextSeq float", qaDoc({ nextSeq: 1.2 })],
    ["archivedAt negative", qaDoc({ archivedAt: -1 })],
    ["archivedAt float", qaDoc({ archivedAt: 1.2 })],
    ["archivedAt string", qaDoc({ archivedAt: "0" })],
    ["archivedAt undefined", qaDoc({ archivedAt: undefined })],
    ["updatedAt negative", qaDoc({ updatedAt: -5 })],
    ["updatedAt float", qaDoc({ updatedAt: 1.2 })],
    ["updatedAt missing", (() => { const d = qaDoc(); delete d.updatedAt; return d; })()],
    ["review missing", (() => { const d = qaDoc(); delete d.review; return d; })()],
    ["review null", qaDoc({ review: null })],
    ["topics missing", (() => { const d = qaDoc(); delete d.topics; return d; })()],
    ["topics null", qaDoc({ topics: null })],
    ["topics string", qaDoc({ topics: "bad" })],
    ["topics number", qaDoc({ topics: 3 })],
    ["topics function", qaDoc({ topics: () => {} })],
    ["topics Date", qaDoc({ topics: new Date() })],
    ["topics Map", qaDoc({ topics: new Map() })],
    ["topics array containing function", qaDoc({ topics: [{ title: "x", body: () => {} }] })],
    ["topics nested accessor side effect", (() => {
      const topic = { id: "qa-1" };
      Object.defineProperty(topic, "title", { enumerable: true, get() { topicsGetterTouched += 1; return "secret"; } });
      return qaDoc({ topics: [topic], review: qaReview({ items: [qaItem("qa-1", { unreadAssistant: true })] }) });
    })()],
  ];
  for (const [name, docValue] of invalidTop) {
    assert.equal(official.hasWorkbenchReview(completeAgent("a1", { metadata: withQa(docValue) }), NOW), false, `${name} fails closed`);
  }
  // R145 r2: topics must be a strict plain record with the exact 13-key topic
  // shape; arrays and private extra fields are rejected fail-closed.
  const pureRecordTopics = buildTopicsFromReview(qaReview({ items: [qaItem("qa-1", { unreadAssistant: true })] }));
  const pureRecordAgent = completeAgent("a1", { metadata: withQa(qaDoc({ topics: pureRecordTopics, review: qaReview({ items: [qaItem("qa-1", { unreadAssistant: true })] }) })) });
  assert.equal(official.hasWorkbenchReview(pureRecordAgent, NOW), true, "strict plain topics record with all 13 keys accepted");
  const arrayTopicsDoc = qaDoc({ topics: [pureRecordTopics["qa-1"]], review: qaReview({ items: [qaItem("qa-1", { unreadAssistant: true })] }) });
  assert.equal(official.hasWorkbenchReview(completeAgent("a1", { metadata: withQa(arrayTopicsDoc) }), NOW), false, "topics array [topic] rejected fail-closed");
  assert.equal(qa.projectQaReview(arrayTopicsDoc, "a1", NOW), null, "topics array is not a valid envelope record");
  // R145 oracle: live awaiting/unread fields still drive the result even when the
  // private full-document schema would reject allowed structural fields (title >48
  // code points, revision above maxTopicSeq, duplicate cardBindings.cardId, >30 active).
  const emptyTopicsDoc = qaDoc({ topics: {}, review: qaReview({ items: [qaItem("qa-1", { unreadAssistant: true })] }) });
  assert.equal(official.hasWorkbenchReview(completeAgent("a1", { metadata: withQa(emptyTopicsDoc) }), NOW), false, "R145 oracle derives from topics, not stored review.items: empty topics means not actionable");
  assert.deepEqual({ ...qa.projectQaReview(emptyTopicsDoc, "a1", NOW) }, { actionable: false, pendingCount: 0, unreadCount: 0, actionableCount: 0, earliestExpiresAt: null, alertRevision: 3 });
  const relaxedFullSchemaTopics = {
    "qa-1": {
      topicId: "qa-1", seq: 1, title: "😀".repeat(49), createdAt: NOW - 5000, updatedAt: NOW - 1000, settledAt: null,
      revision: Number.MAX_SAFE_INTEGER, unreadAssistant: true,
      awaiting: { cardIds: ["c-1"], expiresAt: NOW + 5000 },
      turnCount: 1, turnIds: ["turn-1"], lastAssistantTurnId: "turn-1",
      cardBindings: [
        { cardId: "c-1", callId: "call-1", turnId: "turn-1", attachedAt: NOW - 4000 },
        { cardId: "c-1", callId: "call-2", turnId: "turn-1", attachedAt: NOW - 3000 },
      ],
    },
  };
  const relaxed = completeAgent("a1", { metadata: withQa(qaDoc({
    topics: relaxedFullSchemaTopics,
    review: qaReview({ items: [qaItem("qa-1", { unreadAssistant: true, awaitingExpiresAt: NOW + 5000 })] }),
  })) });
  assert.equal(official.hasWorkbenchReview(relaxed, NOW), true, "projectQaReview mirrors real envelope+topics projection, not the stricter private writer full schema");
  assert.deepEqual({ ...qa.projectQaReview(qaDoc({
    topics: relaxedFullSchemaTopics,
    review: qaReview({ items: [qaItem("qa-1", { unreadAssistant: true, awaitingExpiresAt: NOW + 5000 })] }),
  }), "a1", NOW) }, { actionable: true, pendingCount: 1, unreadCount: 0, actionableCount: 1, earliestExpiresAt: NOW + 5000, alertRevision: 3 });
  // topics accessor above must never have been invoked.
  assert.equal(topicsGetterTouched, 0, "topics accessor is rejected via descriptors without invoking it");
});

test("R147 QA v1: prototype pollution keys inherited/enumerable unknown are rejected without reading inherited data", () => {
  const original = Object.getOwnPropertyDescriptor(Object.prototype, "pollutedExtra");
  try {
    Object.defineProperty(Object.prototype, "pollutedExtra", { value: 1, enumerable: true, configurable: true, writable: true });
    const doc = qaDoc({ review: qaReview({ items: [qaItem("qa-1", { unreadAssistant: true })] }) });
    assert.equal(official.hasWorkbenchReview(completeAgent("a1", { metadata: withQa(doc) }), NOW), false, "inherited unknown key on top-level strict object rejects");
  } finally {
    if (original) Object.defineProperty(Object.prototype, "pollutedExtra", original);
    else delete Object.prototype.pollutedExtra;
  }
  const jsonReview = JSON.parse('{"alertRevision":1,"pendingCount":0,"unreadCount":1,"actionableCount":1,"earliestExpiresAt":null,"items":[{"topicId":"qa-1","unreadAssistant":true,"awaitingExpiresAt":null}],"__proto__":{"x":1}}');
  assert.equal(official.hasWorkbenchReview(completeAgent("a1", { metadata: withQa(qaDoc({ review: jsonReview })) }), NOW), false, "own __proto__ inside review rejects");
  const jsonItem = JSON.parse('{"topicId":"qa-1","unreadAssistant":true,"awaitingExpiresAt":null,"__proto__":{"x":1}}');
  const reviewWithItem = qaReview({ items: [jsonItem] });
  assert.equal(official.hasWorkbenchReview(completeAgent("a1", { metadata: withQa(qaDoc({ review: reviewWithItem })) }), NOW), false, "own __proto__ inside item rejects");
  const inheritedReview = qaReview({ items: [qaItem("qa-1", { unreadAssistant: true })] });
  Object.setPrototypeOf(inheritedReview, { inheritedUnknown: true });
  assert.equal(official.hasWorkbenchReview(completeAgent("a1", { metadata: withQa(qaDoc({ review: inheritedReview })) }), NOW), false, "prototype-inherited review key rejects");
});

test("R147 QA v1: review strict schema — all six fields, items <= 40, unique qa-N topicId, no unknown keys or getters/proxies", () => {
  const withReview = (review, extra = {}) => completeAgent("a1", { metadata: withQa(qaDoc({ review, ...extra })) });
  const active = [qaItem("qa-1", { unreadAssistant: true })];
  const base = qaReview({ items: active });
  for (const [name, bad] of [
    ["alertRevision negative", { ...base, alertRevision: -1 }],
    ["alertRevision float", { ...base, alertRevision: 0.5 }],
    ["pendingCount negative", { ...base, pendingCount: -1 }],
    ["pendingCount float", { ...base, pendingCount: 1.5 }],
    ["unreadCount negative", { ...base, unreadCount: -1 }],
    ["actionableCount negative", { ...base, actionableCount: -1 }],
    ["earliestExpiresAt negative", { ...base, earliestExpiresAt: -1 }],
    ["earliestExpiresAt float", { ...base, earliestExpiresAt: 1.5 }],
    ["earliestExpiresAt string", { ...base, earliestExpiresAt: "5" }],
    ["items missing", (() => { const r = { ...base }; delete r.items; return r; })()],
    ["items null", { ...base, items: null }],
    ["items object", { ...base, items: {} }],
    ["unknown review key", { ...base, extra: 1 }],
  ]) assert.equal(official.hasWorkbenchReview(withReview(bad), NOW), false, `${name} rejected`);

  for (const [name, badItem] of [
    ["topicId qa-0", { ...qaItem("qa-0"), unreadAssistant: true }],
    ["topicId qa-01", { ...qaItem("qa-01"), unreadAssistant: true }],
    ["topicId leading zero", { ...qaItem("qa-010"), unreadAssistant: true }],
    ["topicId too many digits", { ...qaItem("qa-1234567890"), unreadAssistant: true }],
    ["topicId prefix", { ...qaItem("x-qa-1"), unreadAssistant: true }],
    ["topicId empty", { ...qaItem(""), unreadAssistant: true }],
    ["topicId number", { topicId: 1, unreadAssistant: true, awaitingExpiresAt: null }],
    ["unreadAssistant string", { topicId: "qa-1", unreadAssistant: "true", awaitingExpiresAt: null }],
    ["unreadAssistant missing", { topicId: "qa-1", awaitingExpiresAt: NOW + 1 }],
    ["awaitingExpiresAt negative", { topicId: "qa-1", unreadAssistant: true, awaitingExpiresAt: -1 }],
    ["awaitingExpiresAt float", { topicId: "qa-1", unreadAssistant: true, awaitingExpiresAt: 1.5 }],
    ["awaitingExpiresAt string", { topicId: "qa-1", unreadAssistant: true, awaitingExpiresAt: "5" }],
    ["awaitingExpiresAt missing", { topicId: "qa-1", unreadAssistant: true }],
    ["unknown item key", { topicId: "qa-1", unreadAssistant: true, awaitingExpiresAt: null, title: "leak" }],
    ["item array", ["qa-1", true, null]],
  ]) {
    const review = qaReview({ items: [{ topicId: "qa-1", unreadAssistant: true, awaitingExpiresAt: null }, badItem] });
    assert.equal(official.hasWorkbenchReview(withReview(review), NOW), false, `${name} rejected`);
  }

  const forty = Array.from({ length: 40 }, (_, i) => qaItem(`qa-${i + 1}`, { unreadAssistant: true }));
  assert.equal(official.hasWorkbenchReview(withReview(qaReview({ items: forty })), NOW), true, "40 items accepted");
  assert.equal(official.workbenchReviewStatus(withReview(qaReview({ items: forty })), NOW).unreadCount, 40);
  const fortyOne = [...forty, qaItem("qa-41", { unreadAssistant: true })];
  assert.equal(official.hasWorkbenchReview(withReview(qaReview({ items: fortyOne })), NOW), false, "41 items rejected fail-closed");
  assert.equal(official.hasWorkbenchReview(withReview(qaReview({ items: [qaItem("qa-1", { unreadAssistant: true }), qaItem("qa-1", { unreadAssistant: false })] })), NOW), false, "duplicate topicId rejects whole doc");

  // Non-Proxy getters: throwing degrades; self-deleting required nested fields rejects after parse.
  const throwing = {};
  Object.defineProperty(throwing, QA_KEY, { enumerable: true, get() { throw new Error("damaged"); } });
  assert.equal(official.hasWorkbenchReview(completeAgent("a1", { metadata: throwing }), NOW), false);
  const selfDeletingDoc = qaDoc({ review: qaReview({ items: [qaItem("qa-1", { unreadAssistant: true })] }) });
  Object.defineProperty(selfDeletingDoc, "review", {
    enumerable: true,
    configurable: true,
    get() {
      const value = qaReview({ items: [qaItem("qa-1", { unreadAssistant: true })] });
      delete selfDeletingDoc.review;
      return value;
    },
  });
  assert.equal(official.hasWorkbenchReview(completeAgent("a1", { metadata: withQa(selfDeletingDoc) }), NOW), false, "required field deleted by its own getter before presence check rejects");
  let statefulGetterCalls = 0;
  const statefulItem = { topicId: "qa-1", awaitingExpiresAt: null };
  Object.defineProperty(statefulItem, "unreadAssistant", { enumerable: true, get() { statefulGetterCalls += 1; statefulItem.topicId = "bad"; return true; } });
  const statefulReview = qaReview({ items: [statefulItem] });
  // R147-01 r2: an item accessor is a negative case — rejected fail-closed and NEVER executed (zero side effects).
  assert.equal(official.hasWorkbenchReview(completeAgent("a1", { metadata: withQa(qaDoc({ review: statefulReview })) }), NOW), false, "side-effecting item getter rejected");
  assert.equal(statefulGetterCalls, 0, "item getter never executed");
  assert.equal(statefulItem.topicId, "qa-1", "no getter side effect mutated the item");
});

test("R147 QA v1: every JS Proxy position fails closed with zero traps and never falls back to legacy", () => {
  function zeroTrapProxy(target) {
    const counts = { get: 0, has: 0, ownKeys: 0, descriptor: 0, proto: 0 };
    const proxy = new Proxy(target, {
      get(t, p, r) { counts.get += 1; return Reflect.get(t, p, r); },
      has(t, p) { counts.has += 1; return Reflect.has(t, p); },
      ownKeys(t) { counts.ownKeys += 1; return Reflect.ownKeys(t); },
      getOwnPropertyDescriptor(t, p) { counts.descriptor += 1; return Reflect.getOwnPropertyDescriptor(t, p); },
      getPrototypeOf(t) { counts.proto += 1; return Reflect.getPrototypeOf(t); },
    });
    return { proxy, counts, total: () => counts.get + counts.has + counts.ownKeys + counts.descriptor + counts.proto };
  }
  const legacy= withQa(null, { [CHOICES_KEY]: legacyChoicesDoc(), [ANSWERS_KEY]: legacyAnswersDoc({ "qa-1": legacyAnswer("qa-1") }) });
  // Explicit legacy metadata first so each proxy position also proves no legacy promotion.
  const positions = [
    ["complete", () => zeroTrapProxy(completeAgent("a1", { metadata: legacy }))],
    ["metadata", () => { const p = zeroTrapProxy(legacy); const a = completeAgent("a1", { metadata: p.proxy }); return { ...p, make: () => a }; }],
    ["doc", () => { const p = zeroTrapProxy(qaDoc({ review: qaReview({ items: [qaItem("qa-1", { unreadAssistant: true })] }) })); return { ...p, make: () => completeAgent("a1", { metadata: withQa(p.proxy) }) }; }],
    ["review", () => { const p = zeroTrapProxy(qaReview({ items: [qaItem("qa-1", { unreadAssistant: true })] })); return { ...p, make: () => completeAgent("a1", { metadata: withQa(qaDoc({ review: p.proxy })) }) }; }],
    ["items array", () => { const p = zeroTrapProxy([qaItem("qa-1", { unreadAssistant: true })]); return { ...p, make: () => completeAgent("a1", { metadata: withQa(qaDoc({ review: qaReview({ items: p.proxy }) })) }) }; }],
    ["item", () => { const p = zeroTrapProxy(qaItem("qa-1", { unreadAssistant: true })); return { ...p, make: () => completeAgent("a1", { metadata: withQa(qaDoc({ review: qaReview({ items: [p.proxy] }) })) }) }; }],
    ["topics", () => { const p = zeroTrapProxy([]); return { ...p, make: () => completeAgent("a1", { metadata: withQa(qaDoc({ topics: p.proxy, review: qaReview({ items: [qaItem("qa-1", { unreadAssistant: true })] }) })) }) }; }],
  ];
  for (const [name, make] of positions) {
    if (name === "complete") {
      const { proxy, counts, total } = make();
      assert.equal(official.hasWorkbenchReview(proxy, NOW), false, `${name} Proxy rejected`);
      assert.equal(total(), 0, `${name} Proxy traps must stay zero: ${JSON.stringify(counts)}`);
    } else {
      const { proxy, counts, total, make: build } = make();
      void proxy;
      const agent = build();
      assert.equal(official.hasWorkbenchReview(agent, NOW), false, `${name} Proxy rejected`);
      assert.equal(total(), 0, `${name} Proxy traps must stay zero: ${JSON.stringify(counts)}`);
    }
  }
});

// ---------------------------------------------------------------------------
// R147.2 hard priority: new key present (even empty/null/corrupt) never falls back
// ---------------------------------------------------------------------------
test("R147 priority: a present session-workbench-qa own key is the only authority — valid empty, explicit null, corrupt, wrong owner, archived and Proxy never fall back to legacy", () => {
  const legacyMetadata = () => ({ [CHOICES_KEY]: legacyChoicesDoc(), [ANSWERS_KEY]: legacyAnswersDoc({ "qa-1": legacyAnswer("qa-1") }) });

  // Sanity: with the new key completely absent both legacy sources promote.
  const legacyOnly = completeAgent("a1", { metadata: legacyMetadata() });
  assert.equal(official.hasWorkbenchReview(legacyOnly, NOW), true, "absent new key falls back to legacy choices/answers");
  assert.equal(official.workbenchReviewStatus(legacyOnly, NOW).pendingCount, 1);
  assert.equal(official.workbenchReviewStatus(legacyOnly, NOW).unreadCount, 1);

  const cases = [
    ["valid empty authoritative no-todo", withQa(qaDoc({ review: qaReview({ items: [] }) }), legacyMetadata())],
    ["explicit null", withQa(null, legacyMetadata())],
    ["explicit undefined", withQa(undefined, legacyMetadata())],
    ["wrong owner", withQa(qaDoc({ agentId: "other", review: qaReview({ items: [qaItem("qa-1", { unreadAssistant: true })] }) }), legacyMetadata())],
    ["corrupt review", withQa(qaDoc({ review: qaReview({ items: [qaItem("qa-0", { unreadAssistant: true })] }) }), legacyMetadata())],
    ["unknown top-level key", withQa({ ...qaDoc({ review: qaReview({ items: [qaItem("qa-1", { unreadAssistant: true })] }) }), extra: 1 }, legacyMetadata())],
    ["archivedAt non-null", withQa(qaDoc({ archivedAt: NOW - 1, review: qaReview({ items: [qaItem("qa-1", { unreadAssistant: true, awaitingExpiresAt: NOW + 5000 })] }) }), legacyMetadata())],
  ];
  for (const [name, metadata] of cases) {
    const complete = completeAgent("a1", { metadata });
    assert.equal(official.hasWorkbenchReview(complete, NOW), false, `${name}: complete never promotes and never falls back`);
    assert.equal(official.earliestWorkbenchReviewExpiresAt(complete, NOW), null, `${name}: no legacy expiry timer`);
    const wire = JSON.parse(sessionModel.encodeSessionGroup(lightAgent("h1", "w1", "a1", { metadata })).title);
    assert.equal(wire.pendingChoices, undefined, `${name}: light wire suppresses legacy choices summary`);
    if (name === "valid empty authoritative no-todo") {
      assert.deepEqual(wire.workbenchReview, { source: "qa-v1", items: [] }, `${name}: valid QA v1 still marks qa-v1 authority with empty items`);
    } else {
      assert.equal(wire.workbenchReview, undefined, `${name}: corrupt/invalid/new-null/archived doc emits no summary at all`);
    }
    const row = toRows([lightAgent("h1", "w1", "a1", { metadata })])[0];
    if (name === "valid empty authoritative no-todo") {
      assert.deepEqual(row.workbenchReview, { source: "qa-v1", items: [] }, `${name}: decoded row carries the authoritative empty qa-v1 summary`);
    } else {
      assert.equal(row.workbenchReview, undefined, `${name}: decoded row has no review summary`);
    }
    assert.equal(row.pendingChoices, undefined, `${name}: decoded row has no legacy pending summary`);
    const [decorated] = sessionModel.decorateSessionStates([row], null, null, NOW);
    assert.equal(sessionModel.sessionStateBucket(decorated), "running", `${name}: light row keeps official bucket`);
  }

  // One valid actionable new doc ignores legacy counts entirely.
  const newWins = completeAgent("a1", { metadata: withQa(qaDoc({ review: qaReview({ items: [qaItem("qa-9", { unreadAssistant: true })] }) }), legacyMetadata()) });
  const status = official.workbenchReviewStatus(newWins, NOW);
  assert.equal(status.pendingCount, 0, "legacy choices pending not counted when new key present");
  assert.equal(status.unreadCount, 1, "only new QA review items counted");
  assert.equal(status.actionable, true);
});

test("R147 legacy fallback: absent new key reads R140 strict choices + R122 qa-answers read:false only; invalid/wrong-owner legacy docs never promote", () => {
  const answersOnly = completeAgent("a1", { metadata: { [ANSWERS_KEY]: legacyAnswersDoc({ "qa-1": legacyAnswer("qa-1", { read: false, readAt: null }) }) } });
  assert.equal(official.hasWorkbenchReview(answersOnly, NOW), true, "legacy R122 read:false promotes");
  const st = official.workbenchReviewStatus(answersOnly, NOW);
  assert.equal(st.unreadCount, 1);
  assert.equal(st.earliestExpiresAt, null);

  const readTrue = completeAgent("a1", { metadata: { [ANSWERS_KEY]: legacyAnswersDoc({ "qa-1": legacyAnswer("qa-1", { read: true, readAt: NOW - 100 }) }) } });
  assert.equal(official.hasWorkbenchReview(readTrue, NOW), false, "legacy read:true is already read");

  const mixed = legacyAnswersDoc({ "qa-1": legacyAnswer("qa-1"), "qa-2": legacyAnswer("qa-2", { read: true, readAt: NOW - 100 }), "qa-3": legacyAnswer("qa-3") });
  const stMixed = official.workbenchReviewStatus(completeAgent("a1", { metadata: { [ANSWERS_KEY]: mixed } }), NOW);
  assert.equal(stMixed.unreadCount, 2);
  assert.equal(stMixed.pendingCount, 0);

  for (const [name, metadata] of [
    ["answers wrong owner", { [ANSWERS_KEY]: legacyAnswersDoc({ "qa-1": legacyAnswer("qa-1") }, {}, "other") }],
    ["answers unknown top key", { [ANSWERS_KEY]: { ...legacyAnswersDoc({ "qa-1": legacyAnswer("qa-1") }), extra: 1 } }],
    ["answers read/readAt inconsistent", { [ANSWERS_KEY]: legacyAnswersDoc({ "qa-1": legacyAnswer("qa-1", { read: false, readAt: NOW }) }) }],
    ["answers invalid id key", { [ANSWERS_KEY]: legacyAnswersDoc({ "qa-0": legacyAnswer("qa-0") }) }],
    ["answers order mismatch", { [ANSWERS_KEY]: { ...legacyAnswersDoc({ "qa-1": legacyAnswer("qa-1") }), order: ["qa-1", "qa-2"] } }],
    ["answers item answerId mismatch", { [ANSWERS_KEY]: legacyAnswersDoc({ "qa-1": legacyAnswer("qa-2") }) }],
    ["answers question blank", { [ANSWERS_KEY]: legacyAnswersDoc({ "qa-1": legacyAnswer("qa-1", { question: "   " }) }) }],
    ["answers version 2", { [ANSWERS_KEY]: legacyAnswersDoc({ "qa-1": legacyAnswer("qa-1") }, { version: 2 }) }],
    ["answers own __proto__ key", { [ANSWERS_KEY]: JSON.parse('{"version":1,"agentId":"a1","seq":1,"order":["qa-2"],"items":{"__proto__":{"answerId":"qa-2","question":"q","answer":"a","read":false,"readAt":null,"createdAt":1,"updatedAt":1}}}') }],
    ["answers items array", { [ANSWERS_KEY]: legacyAnswersDoc({ "qa-1": legacyAnswer("qa-1") }, { items: [] }) }],
    ["choices wrong owner", { [CHOICES_KEY]: legacyChoicesDoc({}, "other") }],
    ["choices corrupt card", { [CHOICES_KEY]: legacyChoicesDoc({ cards: { "card-1": legacyCard({ expiresAt: "bad" }) } }) }],
  ]) {
    assert.equal(official.hasWorkbenchReview(completeAgent("a1", { metadata }), NOW), false, `${name} fails closed`);
  }
  const snapshotClosed = completeAgent("a1", { status: "closed", metadata: { [ANSWERS_KEY]: legacyAnswersDoc({ "qa-1": legacyAnswer("qa-1") }) } });
  assert.equal(official.hasWorkbenchReview(snapshotClosed, NOW), false, "closed snapshot never promotes");
  const snapshotArchived = completeAgent("a1", { archivedAt: iso(NOW - 10), metadata: { [ANSWERS_KEY]: legacyAnswersDoc({ "qa-1": legacyAnswer("qa-1") }) } });
  assert.equal(official.hasWorkbenchReview(snapshotArchived, NOW), false, "archived snapshot never promotes");
  const qaClosed = completeAgent("a1", { status: "closed", metadata: withQa(qaDoc({ review: qaReview({ items: [qaItem("qa-1", { unreadAssistant: true })] }) })) });
  assert.equal(official.hasWorkbenchReview(qaClosed, NOW), false, "closed snapshot never promotes even with actionable QA review");

  // A non-plain prototype on the legacy items record fails the strict plain-record gate (never promotes).
  const inheritedItems = Object.assign(Object.create({ "qa-2": legacyAnswer("qa-2") }), { "qa-1": legacyAnswer("qa-1") });
  const inheritedDoc = { ...legacyAnswersDoc({ "qa-1": legacyAnswer("qa-1") }), items: inheritedItems };
  assert.equal(official.hasWorkbenchReview(completeAgent("a1", { metadata: { [ANSWERS_KEY]: inheritedDoc } }), NOW), false, "non-plain legacy items container fails closed");
});

// ---------------------------------------------------------------------------
// R147.3 light wire summary + strict decode + decorate promotion
// ---------------------------------------------------------------------------
test("R147 light wire: encodeSessionGroup emits only {source, items:[{unreadAssistant,awaitingExpiresAt}]} — no topicId/title/body/card payload — and qa-v1 empty is explicit authority", () => {
  const secretTopic = {
    "qa-1": {
      topicId: "qa-1", seq: 1, title: "绝密标题 SECRET_BODY_TEXT", createdAt: NOW - 5000, updatedAt: NOW - 1000, settledAt: null,
      revision: 1, unreadAssistant: true, awaiting: { cardIds: ["c-1"], expiresAt: NOW + 2000 },
      turnCount: 1, turnIds: ["turn-1"], lastAssistantTurnId: "turn-1",
      cardBindings: [{ cardId: "c-1", callId: "SECRET_CARD", turnId: "turn-1", attachedAt: NOW - 2000 }],
    },
  };
  const doc = qaDoc({
    topics: secretTopic,
    review: qaReview({
      items: [
        qaItem("qa-1", { unreadAssistant: true, awaitingExpiresAt: NOW + 2000 }),
      ],
    }),
  });
  const metadata = withQa(doc, { [CHOICES_KEY]: legacyChoicesDoc() });
  const group = sessionModel.encodeSessionGroup(lightAgent("h1", "w1", "a1", { metadata }));
  const wire = JSON.parse(group.title);
  assert.deepEqual(wire.workbenchReview, {
    source: "qa-v1",
    items: [
      { unreadAssistant: true, awaitingExpiresAt: NOW + 2000 },
    ],
  });
  assert.equal(wire.pendingChoices, undefined, "new key present suppresses legacy choices on the wire");
  for (const forbidden of ["绝密标题", "SECRET_BODY_TEXT", "SECRET_CARD", "topicId", "topics", QA_KEY]) {
    assert.equal(group.title.includes(forbidden), false, `wire never carries ${forbidden}`);
  }
  assert.deepEqual(Object.keys(wire.workbenchReview).sort(), ["items", "source"]);
  for (const item of wire.workbenchReview.items) assert.deepEqual(Object.keys(item).sort(), ["awaitingExpiresAt", "unreadAssistant"]);
  assert.equal(official.hasWorkbenchReview(completeAgent("a1", { metadata }), NOW), true);

  const emptyDoc = qaDoc({ review: qaReview({ items: [] }), topics: {} });
  const emptyWire = JSON.parse(sessionModel.encodeSessionGroup(lightAgent("h1", "w1", "a1", { metadata: withQa(emptyDoc, { [CHOICES_KEY]: legacyChoicesDoc() }) })).title);
  assert.deepEqual(emptyWire.workbenchReview, { source: "qa-v1", items: [] }, "valid empty QA v1 is explicit authoritative empty");
  assert.equal(emptyWire.pendingChoices, undefined);

  // Absent new key → legacy summary derived from the same R140 strict choices + R122 answers.
  const legacyWire = JSON.parse(sessionModel.encodeSessionGroup(lightAgent("h1", "w1", "a1", { metadata: { [CHOICES_KEY]: legacyChoicesDoc(), [ANSWERS_KEY]: legacyAnswersDoc({ "qa-5": legacyAnswer("qa-5") }) } })).title);
  assert.equal(legacyWire.workbenchReview.source, "legacy");
  assert.deepEqual(legacyWire.workbenchReview.items, [
    { unreadAssistant: false, awaitingExpiresAt: NOW + 60_000 },
    { unreadAssistant: true, awaitingExpiresAt: null },
  ]);
  assert.deepEqual(legacyWire.pendingChoices, { expiresAt: [NOW + 60_000] }, "legacy pendingChoices summary remains for backward compatibility");

  const answersOnlyWire = JSON.parse(sessionModel.encodeSessionGroup(lightAgent("h1", "w1", "a1", { metadata: { [ANSWERS_KEY]: legacyAnswersDoc({ "qa-5": legacyAnswer("qa-5") }) } })).title);
  assert.deepEqual(answersOnlyWire.workbenchReview, { source: "legacy", items: [{ unreadAssistant: true, awaitingExpiresAt: null }] });
  assert.equal(answersOnlyWire.pendingChoices, undefined);

  const noneWire = JSON.parse(sessionModel.encodeSessionGroup(lightAgent("h1", "w1", "a1", { metadata: {} })).title);
  assert.equal(noneWire.workbenchReview, undefined, "no actionable legacy summary omits workbenchReview");
});

test("R147 decode: workbenchReview summaries are strictly validated at the boundary; malformed ones are ignored while the row stays usable", () => {
  const base = JSON.parse(sessionModel.encodeSessionGroup(lightAgent("h1", "w1", "a1", { metadata: withQa(qaDoc({ review: qaReview({ items: [qaItem("qa-1", { unreadAssistant: true, awaitingExpiresAt: NOW + 100 })] }) })) })).title);
  assert.deepEqual(sessionModel.decodeSessionSnapshot(JSON.stringify(base)).workbenchReview, { source: "qa-v1", items: [{ unreadAssistant: true, awaitingExpiresAt: NOW + 100 }] });
  const goodLegacy = { ...base, workbenchReview: { source: "legacy", items: [{ unreadAssistant: false, awaitingExpiresAt: NOW + 100 }] } };
  assert.deepEqual(sessionModel.decodeSessionSnapshot(JSON.stringify(goodLegacy)).workbenchReview, goodLegacy.workbenchReview);

  const malformed = [
    ["null", null],
    ["string", "qa-v1"],
    ["array", []],
    ["missing source", { items: [] }],
    ["unknown source", { source: "qa-v2", items: [] }],
    ["legacy source upper-case", { source: "LEGACY", items: [] }],
    ["missing items", { source: "qa-v1" }],
    ["items not array", { source: "qa-v1", items: {} }],
    ["unknown summary key", { source: "qa-v1", items: [], extra: 1 }],
    ["qa-v1 41 items", { source: "qa-v1", items: Array.from({ length: 41 }, () => ({ unreadAssistant: true, awaitingExpiresAt: null })) }],
    ["legacy above bound (513 items)", { source: "legacy", items: Array.from({ length: 513 }, (_, i) => ({ unreadAssistant: false, awaitingExpiresAt: NOW + i })) }],
    ["item null", { source: "qa-v1", items: [null] }],
    ["item missing unread", { source: "qa-v1", items: [{ awaitingExpiresAt: null }] }],
    ["item unread non-boolean", { source: "qa-v1", items: [{ unreadAssistant: 1, awaitingExpiresAt: null }] }],
    ["item neither pending nor unread", { source: "qa-v1", items: [{ unreadAssistant: false, awaitingExpiresAt: null }] }],
    ["item awaiting string", { source: "legacy", items: [{ unreadAssistant: false, awaitingExpiresAt: "1" }] }],
    ["item awaiting negative", { source: "legacy", items: [{ unreadAssistant: false, awaitingExpiresAt: -1 }] }],
    ["item awaiting float", { source: "legacy", items: [{ unreadAssistant: false, awaitingExpiresAt: 1.5 }] }],
    ["item unknown key", { source: "qa-v1", items: [{ unreadAssistant: true, awaitingExpiresAt: null, topicId: "qa-1" }] }],
    ["item missing awaiting", { source: "qa-v1", items: [{ unreadAssistant: true }] }],
  ];
  for (const [name, value] of malformed) {
    const row = sessionModel.decodeSessionSnapshot(JSON.stringify({ ...base, workbenchReview: value }));
    assert.ok(row, `${name}: row itself stays usable`);
    assert.equal(row.id, "a1");
    assert.equal(row.workbenchReview, undefined, `${name}: malformed summary ignored fail-closed`);
    assert.equal(row.workbenchReviewStatus, "invalid", `${name}: explicit invalid sentinel retained`);
  }
  // R147 r2: legacy 41+ unread summaries stay valid and identical to the complete path; QA v1 stays capped at 40.
  const legacy41 = { source: "legacy", items: Array.from({ length: 41 }, () => ({ unreadAssistant: true, awaitingExpiresAt: null })) };
  assert.ok(qa.parseWorkbenchReviewSummary(legacy41), "legacy 41-item summary accepted");
  assert.deepEqual({ ...qa.workbenchReviewStatusFromSummary(legacy41, NOW) }, { actionable: true, pendingCount: 0, unreadCount: 41, actionableCount: 41, earliestExpiresAt: null });
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([sessionModel.decodeSessionSnapshot(JSON.stringify({ ...base, workbenchReview: legacy41 }))], null, null, NOW)[0]), "needs_confirm");
  const parses = qa.parseWorkbenchReviewSummary({ source: "qa-v1", items: [{ unreadAssistant: false, awaitingExpiresAt: 7 }] });
  assert.deepEqual(parses, { source: "qa-v1", items: [{ unreadAssistant: false, awaitingExpiresAt: 7 }] });
});

test("R147/R165 decorate: any actionable review promotes a main session to unified needs_confirm; expiry falls back to the underlying unified state unless unreadAssistant keeps it orange", () => {
  const awaitingDoc = qaDoc({ review: qaReview({ items: [qaItem("qa-1", { unreadAssistant: false, awaitingExpiresAt: NOW + 5000 })] }) });
  const completeAwaiting = completeAgent("a1", { status: "idle", requiresAttention: false, metadata: withQa(awaitingDoc) });
  const row = toRows([lightAgent("h1", "w1", "a1", { status: "idle", metadata: withQa(awaitingDoc) })])[0];
  const promotedComplete = sessionModel.decorateSessionStates([row], new Map([[official.agentStateKey("h1", "a1"), completeAwaiting]]), null, NOW);
  assert.equal(sessionModel.sessionStateBucket(promotedComplete[0]), "needs_confirm");
  assert.equal(sessionModel.sessionStatusLabel(promotedComplete[0]), "待确认");
  assert.equal(sessionModel.sessionIsListed(promotedComplete[0]), true, "promoted needs_confirm is always listed");
  assert.deepEqual({ ...sessionModel.summarizeSessions(promotedComplete) }, { total: 1, running: 0, active: 1, leadKind: "needs_confirm", state: "needs_confirm", idle: 0 });
  const visuals = treeModel.indicatorVisual("needs_confirm", { surface0: "#ffffff", surface1: "#f4f4f5", surface2: "#e4e4e7", border: "#d4d4d8", foreground: "#09090b", foregroundMuted: "#71717a", accent: "#16a34a", accentForeground: "#ffffff", statusSuccess: "#22c55e", statusWarning: "#d97706", statusDanger: "#dc2626" });
  assert.equal(visuals.color, "#d97706", "orange remains host theme.colors.statusWarning");
  assert.equal(visuals.glyphKind, "warning");
  // After awaiting expiry without unread the base official bucket returns.
  const restored = sessionModel.decorateSessionStates([row], new Map([[official.agentStateKey("h1", "a1"), completeAwaiting]]), null, NOW + 5000);
  assert.equal(sessionModel.sessionStateBucket(restored[0]), "done", "idle+read is official done after expiry");
  assert.equal(sessionModel.sessionIsListed(restored[0]), false);

  // Same doc with unreadAssistant=true stays orange (blue unread becomes orange needs_input) after expiry.
  const unreadDoc = qaDoc({ review: qaReview({ items: [qaItem("qa-1", { unreadAssistant: true, awaitingExpiresAt: NOW + 5000 })] }) });
  const completeUnread = completeAgent("a1", { status: "idle", metadata: withQa(unreadDoc) });
  const rowUnread = toRows([lightAgent("h1", "w1", "a1", { status: "idle", metadata: withQa(unreadDoc) })])[0];
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([rowUnread], new Map([[official.agentStateKey("h1", "a1"), completeUnread]]), null, NOW)[0]), "needs_confirm");
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([rowUnread], new Map([[official.agentStateKey("h1", "a1"), completeUnread]]), null, NOW + 5000)[0]), "needs_confirm", "still orange after awaiting expires thanks to unreadAssistant");
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([rowUnread], new Map([[official.agentStateKey("h1", "a1"), completeUnread]]), null, NOW + 9_999_999)[0]), "needs_confirm");

  // Light-only pure unread (no complete data) promotes as well.
  const lightBlue = sessionModel.decodeSessionSnapshot(JSON.stringify({
    ...JSON.parse(sessionModel.encodeSessionGroup(lightAgent("h1", "w1", "a1", { status: "running" })).title),
    workbenchReview: { source: "qa-v1", items: [{ unreadAssistant: true, awaitingExpiresAt: null }] },
  }));
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([lightBlue], null, null, NOW)[0]), "needs_confirm");

  // Authority: stale/older light summary loses to live complete snapshot; invalid connection lets newer light win.
  const completeClear = completeAgent("a1", { status: "running", updatedAt: iso(NOW + 1000), metadata: withQa(qaDoc({ review: qaReview({ items: [] }) })) });
  const lightActionable = toRows([lightAgent("h1", "w1", "a1", { status: "running", updatedAt: iso(NOW + 2000), metadata: withQa(unreadDoc) })])[0];
  const liveAuth = sessionModel.decorateSessionStates([lightActionable], new Map([[official.agentStateKey("h1", "a1"), completeClear]]), new Set(["h1"]), NOW);
  assert.equal(sessionModel.sessionStateBucket(liveAuth[0]), "running", "live complete snapshot authoritative over light review summary");
  const degradedAuth = sessionModel.decorateSessionStates([lightActionable], new Map([[official.agentStateKey("h1", "a1"), completeClear]]), new Set(), NOW);
  assert.equal(sessionModel.sessionStateBucket(degradedAuth[0]), "needs_confirm", "invalid connection + strictly newer light summary wins");
  const olderLight = toRows([lightAgent("h1", "w1", "a1", { status: "running", updatedAt: iso(NOW - 2000), metadata: withQa(unreadDoc) })])[0];
  const oldDegraded = sessionModel.decorateSessionStates([olderLight], new Map([[official.agentStateKey("h1", "a1"), completeClear]]), new Set(), NOW);
  assert.equal(sessionModel.sessionStateBucket(oldDegraded[0]), "running", "degraded connection still trusts complete when it is not older");

  // Index summary/sort picks up the promoted official bucket without a seventh kind.
  const index = sessionModel.buildSessionIndex([row], { showBackgroundSessions: true, fullAgentStates: new Map([[official.agentStateKey("h1", "a1"), completeAwaiting]]), nowMs: NOW });
  const view = index.views.get(row.workspace.key);
  assert.ok(view);
  assert.equal(view.visibleRows[0].stateBucket, "needs_confirm");
  assert.equal(view.summaryAll.leadKind, "needs_confirm");
  assert.equal(view.summaryAll.state, "needs_confirm");
  assert.deepEqual(view.listedTree.roots.map((n) => n.row.id), ["a1"], "promoted idle row is listed as unified needs_confirm");
});

test("R147/R165 labels: shared six-state 待确认 orange / 待查看 green; status groups keep needs_confirm and needs_review separate", async () => {
  assert.equal(treeModel.STATUS_GROUP_LABELS.needs_confirm, "待确认");
  assert.equal(treeModel.STATUS_GROUP_LABELS.error, "出错");
  assert.equal(treeModel.STATUS_GROUP_LABELS.running, "运行中");
  assert.equal(treeModel.STATUS_GROUP_LABELS.waiting, "等待中");
  assert.equal(treeModel.STATUS_GROUP_LABELS.needs_review, "待查看");
  assert.equal(treeModel.STATUS_GROUP_LABELS.done, "已完成");
  assert.equal(treeModel.STATUS_GROUP_LABELS.needs_input, undefined);
  assert.equal(treeModel.STATUS_GROUP_LABELS.attention, undefined);
  assert.equal(sessionModel.sessionStatusLabel({ status: "idle", requiresAttention: true, attentionReason: "permission", backgroundWork: { count: 0 }, stateBucket: "needs_confirm" }), "待确认");
  assert.equal(sessionModel.sessionStatusLabel({ status: "idle", requiresAttention: true, attentionReason: "finished", backgroundWork: { count: 0 }, stateBucket: "needs_review" }), "待查看");
  const sections = treeModel.assembleStatusSections({
    statusGroups: [
      { key: "needs_confirm", title: "needs_confirm", color: null, items: [{ kind: "workspace", key: "w1", hostId: "h1", id: "w1" }] },
      { key: "needs_review", title: "needs_review", color: null, items: [{ kind: "workspace", key: "w2", hostId: "h1", id: "w2" }] },
    ],
  });
  // R165: needs_confirm (orange) and needs_review (green) are distinct states in priority order.
  assert.deepEqual(sections.map((s) => [s.indicator, s.label]), [["needs_confirm", "待确认"], ["needs_review", "待查看"]]);
  assert.deepEqual(sections[0].workspaceRefs.map((ref) => ref.id), ["w1"]);
  assert.deepEqual(sections[1].workspaceRefs.map((ref) => ref.id), ["w2"]);
  assert.equal(treeModel.statusViewGroupIndicator("attention"), "needs_review");
  assert.equal(treeModel.statusViewGroupIndicator("needs_input"), "needs_confirm");
  assert.equal(treeModel.statusViewGroupIndicator("failed"), "error");
  assert.equal(treeModel.STATUS_GROUP_ORDER.includes("needs_review"), true);
  assert.equal(treeModel.STATUS_GROUP_ORDER.includes("attention"), false);
  const visual = treeModel.indicatorVisual("needs_review", { surface0: "#ffffff", surface1: "#f4f4f5", surface2: "#e4e4e7", border: "#d4d4d8", foreground: "#09090b", foregroundMuted: "#71717a", accent: "#16a34a", accentForeground: "#ffffff", statusSuccess: "#22c55e", statusWarning: "#d97706", statusDanger: "#dc2626" });
  assert.equal(visual.color, "#22c55e", "needs_review is green statusSuccess");
  assert.equal(visual.label, "待查看");
  assert.equal(sessionModel.sessionStatusLabel({ status: "idle", requiresAttention: true, attentionReason: "finished", backgroundWork: { count: 0 }, stateBucket: "needs_review" }), "待查看", "individual main session needs_review uses green 待查看");
});

// ---------------------------------------------------------------------------
// R147.4 directory single expiry timer across complete + light review summaries
// ---------------------------------------------------------------------------
test("R147 directory: one expiry timer tracks complete/light earliest still-valid awaitingExpiresAt; pure blue unread never arms; after expiry unreadAssistant stays orange and no unread restores timer-free", async () => {
  const clock = createFakeClock(NOW);
  const docA = qaDoc({ review: qaReview({ items: [qaItem("qa-1", { unreadAssistant: true, awaitingExpiresAt: NOW + 5000 }), qaItem("qa-2", { unreadAssistant: true, awaitingExpiresAt: null })] }) }, "a");
  const agentA = completeAgent("a", { updatedAt: iso(NOW), metadata: withQa(docA) });
  const docB = qaDoc({ review: qaReview({ items: [qaItem("qa-3", { unreadAssistant: false, awaitingExpiresAt: NOW + 9000 })] }) }, "b");
  const agentB = completeAgent("b", { updatedAt: iso(NOW), metadata: withQa(docB) });
  const agentC = completeAgent("c", { updatedAt: iso(NOW), metadata: withQa(qaDoc({ review: qaReview({ items: [qaItem("qa-4", { unreadAssistant: true, awaitingExpiresAt: null })] }) }, "c")) });
  const host = createFakeHost("h1", [agentA, agentB, agentC]);
  const directory = new official.OfficialAgentStateDirectory({ getClient: () => host.api, scheduler: clock.scheduler, now: clock.now });
  let notifications = 0;
  directory.subscribe(() => { notifications += 1; });
  directory.setOnlineHosts(["h1"]);
  await flush();
  assert.equal(directory.states.size, 3);
  assert.deepEqual(clock.pendingDelays(), [5000], "only the earliest still-valid awaitingExpiresAt arms; pure blue unread C and B's later expiry do not create extra timers");

  // Advance to A's expiry: A remains actionable through unreadAssistant; timer re-arms for B only.
  clock.advance(5000);
  const before = notifications;
  assert.equal(await clock.runNext(), 5000);
  assert.ok(notifications > before, "expiry notifies subscribers");
  assert.equal(official.hasWorkbenchReview(directory.states.get(official.agentStateKey("h1", "a")), clock.now()), true, "A stays orange after awaiting expires because unreadAssistant is true");
  assert.deepEqual(clock.pendingDelays(), [4000], "next active expiry is B (9000-5000)");

  // B resolves unread? B has unreadAssistant false → after expiry it is no longer actionable and no timer remains.
  clock.advance(4000);
  assert.equal(await clock.runNext(), 4000);
  assert.equal(official.hasWorkbenchReview(directory.states.get(official.agentStateKey("h1", "b")), clock.now()), false, "B restores official bucket after expiry");
  assert.equal(official.hasWorkbenchReview(directory.states.get(official.agentStateKey("h1", "a")), clock.now()), true);
  assert.equal(official.hasWorkbenchReview(directory.states.get(official.agentStateKey("h1", "c")), clock.now()), true, "pure blue C remains actionable without ever arming a timer");
  assert.equal(clock.pendingCount(), 0, "no timer remains for pure unread or expired non-unread");

  // Live update adds a near expiry on pure-blue C; exactly one timer re-arms.
  const cDue = { ...agentC, updatedAt: iso(clock.now() + 10), metadata: withQa(qaDoc({ updatedAt: clock.now() + 10, review: qaReview({ items: [qaItem("qa-4", { unreadAssistant: true, awaitingExpiresAt: clock.now() + 2000 })] }) }, "c")) };
  host.pushUpsert(cDue);
  assert.deepEqual(clock.pendingDelays(), [2000]);
  directory.dispose();
  assert.equal(clock.pendingCount(), 0, "dispose clears the timer");
  assert.equal(host.released(), 1);
});

test("R147 directory: light review summaries drive the same single timer without a complete snapshot; pure blue unread and authoritative empty never arm", async () => {
  const clock = createFakeClock(NOW);
  const directory = new official.OfficialAgentStateDirectory({ getClient: () => ({ agents: { list: async () => { throw new Error("offline"); } } }), scheduler: clock.scheduler, now: clock.now });
  directory.setLightStates(new Map([
    [official.agentStateKey("h1", "blue"), { updatedAt: iso(NOW), workbenchReview: { source: "qa-v1", items: [{ unreadAssistant: true, awaitingExpiresAt: null }] } }],
    [official.agentStateKey("h1", "empty"), { updatedAt: iso(NOW), workbenchReview: { source: "qa-v1", items: [] }, pendingChoices: { expiresAt: [NOW + 100] } }],
  ]));
  assert.equal(clock.pendingCount(), 0, "pure blue unread and authoritative qa-v1 empty (ignoring legacy pendingChoices) arm nothing");
  directory.setLightStates(new Map([
    [official.agentStateKey("h1", "blue"), { updatedAt: iso(NOW), workbenchReview: { source: "qa-v1", items: [{ unreadAssistant: true, awaitingExpiresAt: null }] } }],
    [official.agentStateKey("h1", "due"), { updatedAt: iso(NOW), workbenchReview: { source: "qa-v1", items: [{ unreadAssistant: true, awaitingExpiresAt: NOW + 4000 }, { unreadAssistant: false, awaitingExpiresAt: NOW + 8000 }] } }],
  ]));
  assert.deepEqual(clock.pendingDelays(), [4000], "light QA review earliest awaiting arms one timer");
  let notifications = 0;
  directory.subscribe(() => { notifications += 1; });
  clock.advance(4000);
  assert.equal(await clock.runNext(), 4000);
  assert.ok(notifications > 0, "expiry notifies so the frozen evaluation clock refreshes");
  assert.deepEqual(clock.pendingDelays(), [4000], "re-arms for the second item at 8000");
  // Legacy light summary continues to arm through the same path (backward compatibility).
  directory.setLightStates(new Map([[official.agentStateKey("h1", "old"), { updatedAt: iso(NOW), pendingChoices: { expiresAt: [clock.now() + 1500] } }]]));
  assert.deepEqual(clock.pendingDelays(), [1500]);
  directory.setLightStates(new Map([[official.agentStateKey("h1", "old"), { updatedAt: iso(NOW), pendingChoices: { expiresAt: [clock.now() + 1500] } }]]));
  assert.equal(clock.pendingCount(), 1, "still exactly one timer");
  directory.dispose();
  assert.equal(clock.pendingCount(), 0);
});
