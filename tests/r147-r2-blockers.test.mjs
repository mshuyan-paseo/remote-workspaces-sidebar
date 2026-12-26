/**
 * R147 r2 audit blockers (eagor-pc e3a943f6):
 *  - R147-01: accessors/getters anywhere in metadata/doc/review/topics/items/arrays are never executed; fail closed.
 *  - R147-02: non-plain prototypes, Array subclasses, inherited/hidden/extra/Symbol keys and polluted prototypes fail closed.
 *  - R147-03: malformed light-wire workbenchReview keeps an explicit invalid sentinel; decorate + directory never fall back to pendingChoices.
 *  - suggestion: legacy qa-answers never executes item getters; 41+ legacy unread items stay consistent on the light wire.
 */
import assert from "node:assert/strict";
import { types as utilTypes } from "node:util";
import { test } from "node:test";
import * as qa from "../client/session-workbench-qa.ts";
import * as official from "../client/official-agent-state.ts";
import * as sessionModel from "../client/session-model.ts";

const NOW = Date.parse("2026-12-26T12:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString();
const QA_KEY = "session-workbench-qa";
const ANSWERS_KEY = "session-workbench-qa-answers";

function qaItem(topicId = "qa-1", over = {}) {
  return { topicId, unreadAssistant: true, awaitingExpiresAt: null, ...over };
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
      topicId, seq: index + 1, title: `问答主题 ${index + 1}`, createdAt: NOW - 5000 + index, updatedAt: NOW - 1000,
      settledAt: unread || awaiting !== null ? null : NOW - 500, revision: 1, unreadAssistant: unread, awaiting,
      turnCount: 1, turnIds: [`turn-${index + 1}`], lastAssistantTurnId: unread ? `turn-${index + 1}` : null, cardBindings: [],
    };
  }
  return topics;
}
function qaReview(over = {}) {
  const items = Object.prototype.hasOwnProperty.call(over, "items") ? over.items : [qaItem()];
  let pendingCount = 0;
  let unreadCount = 0;
  let earliestExpiresAt = null;
  if (Array.isArray(items) && !utilTypes.isProxy(items)) {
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
  }
  return {
    alertRevision: 1,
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
  return { version: 1, agentId, revision: 1, nextSeq: 2, archivedAt: null, updatedAt: NOW - 1000, review, topics, ...over };
}
function completeAgent(id, extra = {}) {
  return { id, status: "running", updatedAt: iso(NOW), archivedAt: null, metadata: {}, ...extra };
}
function lightAgent(hostId = "h1", workspaceId = "w1", id = "a1", extra = {}) {
  return {
    ref: { kind: "agent", key: JSON.stringify([hostId, id]), hostId, id },
    hostId, workspace: { kind: "workspace", key: JSON.stringify([hostId, workspaceId]), hostId, id: workspaceId },
    parentAgent: null, id, workspaceId, provider: "dsh", status: "running", backgroundWork: { count: 0 }, background: false,
    createdAt: iso(NOW - 60_000), updatedAt: iso(NOW), lastActivityAt: iso(NOW), title: id, cwd: "/work", model: null,
    currentModeId: null, thinkingOptionId: null, requiresAttention: false, attentionReason: null, parentAgentId: null, labels: {}, metadata: {},
    ...extra,
  };
}
function getterCounted(target, key, value) {
  const counter = { count: 0 };
  Object.defineProperty(target, key, { enumerable: true, configurable: true, get() { counter.count += 1; return value; } });
  return counter;
}
function legacyAnswer(id, over = {}) {
  return { answerId: id, question: `Q ${id}`, answer: `A ${id}`, read: false, readAt: null, createdAt: NOW - 2000, updatedAt: NOW - 1000, ...over };
}
function legacyAnswersDoc(items, over = {}, agentId = "a1") {
  return { version: 1, agentId, seq: Object.keys(items).length, order: Object.keys(items), items, ...over };
}
function legacyLegacy(id, read = false) {
  return { version: 1, agentId: "a1", seq: 2, archivedAt: null, updatedAt: NOW - 1000, cards: {
    "card-1": { cardId: "card-1", inputKey: "k", title: "t", mode: "multi", allowNote: false, groups: [], items: [{ id: "yes", label: "y" }], actions: [{ id: "submit", label: "s", kind: "primary", submitsSelections: true }], createdAt: NOW - 1000, expiresAt: NOW + 60_000, submission: null, resolved: null },
  } };
}
function createFakeClock(start) {
  let now = start;
  let nextId = 0;
  const pending = new Map();
  return {
    now: () => now,
    scheduler: {
      setTimeout(callback, delayMs) { nextId += 1; pending.set(nextId, { callback, delayMs }); return nextId; },
      clearTimeout(handle) { pending.delete(handle); },
    },
    pendingDelays() { return [...pending.values()].map((task) => task.delayMs); },
    pendingCount() { return pending.size; },
  };
}

test("R147 r2 R147-01: accessors/getters on metadata/doc/review/review.items/item/topics and legacy qa-answers are rejected without executing a single getter", () => {
  const validDoc = () => qaDoc();

  // metadata container property accessor
  {
    const metadata = {};
    const counter = getterCounted(metadata, QA_KEY, validDoc());
    const agent = completeAgent("a1", { metadata });
    assert.equal(official.hasWorkbenchReview(agent, NOW), false);
    assert.equal(counter.count, 0, "metadata[session-workbench-qa] getter must not run");
  }
  // complete snapshot metadata field accessor
  {
    const agent = { ...completeAgent("a1") };
    const counter = getterCounted(agent, "metadata", { [QA_KEY]: validDoc() });
    assert.equal(official.hasWorkbenchReview(agent, NOW), false);
    assert.equal(counter.count, 0, "complete.metadata getter must not run");
  }
  // complete snapshot status field accessor
  {
    const agent = completeAgent("a1", { metadata: { [QA_KEY]: validDoc() } });
    delete agent.status;
    const counter = getterCounted(agent, "status", "running");
    assert.equal(official.hasWorkbenchReview(agent, NOW), false);
    assert.equal(counter.count, 0, "complete.status getter must not run");
  }
  // doc-level getters
  for (const key of ["version", "agentId", "revision", "nextSeq", "archivedAt", "updatedAt", "review", "topics"]) {
    const doc = validDoc();
    const original = doc[key];
    const counter = getterCounted(doc, key, original);
    const agent = completeAgent("a1", { metadata: { [QA_KEY]: doc } });
    assert.equal(official.hasWorkbenchReview(agent, NOW), false, `doc.${key} getter rejected`);
    assert.equal(counter.count, 0, `doc.${key} getter never executed`);
    const light = lightAgent("h1", "w1", "a1", { metadata: { [QA_KEY]: doc } });
    assert.equal(qa.summarizeWorkbenchReview(light), null, `encode doc.${key} getter yields no summary`);
    assert.equal(counter.count, 0, `encode never executes doc.${key} getter`);
  }
  // review-level getters
  for (const key of ["alertRevision", "pendingCount", "unreadCount", "actionableCount", "earliestExpiresAt", "items"]) {
    const review = qaReview();
    const original = review[key];
    const counter = getterCounted(review, key, original);
    const agent = completeAgent("a1", { metadata: { [QA_KEY]: qaDoc({ review }) } });
    assert.equal(official.hasWorkbenchReview(agent, NOW), false, `review.${key} getter rejected`);
    assert.equal(counter.count, 0, `review.${key} getter never executed`);
  }
  // item-level getters (including the old wrong-positive unreadAssistant side-effect case)
  for (const key of ["topicId", "unreadAssistant", "awaitingExpiresAt"]) {
    const item = qaItem("qa-1");
    const original = item[key];
    const counter = getterCounted(item, key, key === "awaitingExpiresAt" ? NOW + 5000 : original);
    const agent = completeAgent("a1", { metadata: { [QA_KEY]: qaDoc({ review: qaReview({ items: [item] }) }) } });
    assert.equal(official.hasWorkbenchReview(agent, NOW), false, `item.${key} getter rejected`);
    assert.equal(counter.count, 0, `item.${key} getter never executed`);
  }
  // array index accessor
  {
    const item = qaItem("qa-1");
    const items = [item];
    delete items[0];
    const counter = getterCounted(items, "0", item);
    const agent = completeAgent("a1", { metadata: { [QA_KEY]: qaDoc({ review: qaReview({ items }) }) } });
    assert.equal(official.hasWorkbenchReview(agent, NOW), false, "array index getter rejected");
    assert.equal(counter.count, 0, "array index getter never executed");
  }
  // topics nested array/object getters
  {
    const topic = { id: "qa-1" };
    const counter = getterCounted(topic, "title", "secret");
    const agent = completeAgent("a1", { metadata: { [QA_KEY]: validDoc() } });
    agent.metadata[QA_KEY].topics = [topic];
    assert.equal(official.hasWorkbenchReview(agent, NOW), false, "topics nested object accessor rejected");
    assert.equal(counter.count, 0, "topics nested getter never executed");
  }
  {
    const inner = { title: "secret" };
    const topics = [inner];
    delete topics[0];
    const counter = getterCounted(topics, "0", inner);
    const agent = completeAgent("a1", { metadata: { [QA_KEY]: validDoc() } });
    agent.metadata[QA_KEY].topics = topics;
    assert.equal(official.hasWorkbenchReview(agent, NOW), false, "topics array index accessor rejected");
    assert.equal(counter.count, 0, "topics array getter never executed");
  }
  // legacy qa-answers item/doc getters are also never executed
  {
    const item = legacyAnswer("qa-1");
    const counter = getterCounted(item, "read", false);
    const agent = completeAgent("a1", { metadata: { [ANSWERS_KEY]: legacyAnswersDoc({ "qa-1": item }) } });
    assert.equal(official.hasWorkbenchReview(agent, NOW), false, "legacy answer item.read getter rejected");
    assert.equal(counter.count, 0, "legacy item getter never executed");
    const light = lightAgent("h1", "w1", "a1", { metadata: { [ANSWERS_KEY]: legacyAnswersDoc({ "qa-1": item }) } });
    assert.equal(qa.summarizeWorkbenchReview(light), null, "legacy encoded summary rejects getter without executing it");
    assert.equal(counter.count, 0);
  }
  {
    const doc = legacyAnswersDoc({ "qa-1": legacyAnswer("qa-1") });
    delete doc.items;
    const counter = getterCounted(doc, "items", { "qa-1": legacyAnswer("qa-1") });
    const agent = completeAgent("a1", { metadata: { [ANSWERS_KEY]: doc } });
    assert.equal(official.hasWorkbenchReview(agent, NOW), false, "legacy doc.items getter rejected");
    assert.equal(counter.count, 0, "legacy doc getter never executed");
  }
  // Plain valid docs still pass.
  assert.equal(official.hasWorkbenchReview(completeAgent("a1", { metadata: { [QA_KEY]: validDoc() } }), NOW), true);
});

test("R147 r2 R147-02: strict plain objects/pure arrays reject non-plain prototypes, Array subclasses, hidden/non-enumerable/symbol/extra keys, and polluted Object/Array prototypes", () => {
  const actionableDoc = () => qaDoc({ review: qaReview({ items: [qaItem("qa-1", { awaitingExpiresAt: NOW + 5000 })] }) });
  const promoted = (doc, agentId = "a1") => official.hasWorkbenchReview(completeAgent(agentId, { metadata: { [QA_KEY]: doc } }), NOW);

  // non-plain prototypes / class instances on doc, review, item
  const customDoc = Object.assign(Object.create({ inherited: 1 }), actionableDoc());
  assert.equal(promoted(customDoc), false, "doc with custom prototype rejected");
  class DocClass { constructor() { Object.assign(this, actionableDoc()); } }
  assert.equal(promoted(new DocClass()), false, "class-instance doc rejected");
  const customReview = Object.assign(Object.create({ inherited: 1 }), qaReview({ items: [qaItem()] }));
  assert.equal(promoted(qaDoc({ review: customReview })), false, "review with custom prototype rejected");
  const customItem = Object.assign(Object.create({ inherited: 1 }), qaItem());
  assert.equal(promoted(qaDoc({ review: qaReview({ items: [customItem] }) })), false, "item with custom prototype rejected");
  // hidden unknown keys / symbol keys / non-enumerable whitelisted fields
  {
    const doc = actionableDoc();
    Object.defineProperty(doc, "hidden", { value: 1, enumerable: false, configurable: true });
    assert.equal(promoted(doc), false, "non-enumerable hidden doc key rejected");
  }
  {
    const doc = actionableDoc();
    doc[Symbol("hidden-symbol")] = 1;
    assert.equal(promoted(doc), false, "symbol own key on doc rejected");
  }
  {
    const review = qaReview({ items: [qaItem()] });
    review[Symbol("review-symbol")] = 1;
    assert.equal(promoted(qaDoc({ review })), false, "symbol own key on review rejected");
  }
  {
    const item = qaItem();
    Object.defineProperty(item, "hidden", { value: 1, enumerable: false, configurable: true });
    assert.equal(promoted(qaDoc({ review: qaReview({ items: [item] }) })), false, "hidden key on item rejected");
  }
  {
    const item = qaItem();
    item[Symbol("item-symbol")] = 1;
    assert.equal(promoted(qaDoc({ review: qaReview({ items: [item] }) })), false, "symbol key on item rejected");
  }
  {
    const doc = actionableDoc();
    Object.defineProperty(doc, "version", { value: 1, enumerable: false, configurable: true, writable: true });
    assert.equal(promoted(doc), false, "non-enumerable whitelisted doc field rejected");
  }
  // arrays: subclass, custom prototype, extra/hidden/symbol properties
  class ItemsSubclass extends Array {}
  const subclassItems = new ItemsSubclass();
  subclassItems.push(qaItem());
  assert.equal(promoted(qaDoc({ review: qaReview({ items: subclassItems }) })), false, "Array subclass review.items rejected");
  const protoItems = [qaItem()];
  Object.setPrototypeOf(protoItems, { custom: true });
  assert.equal(promoted(qaDoc({ review: qaReview({ items: protoItems }) })), false, "array with custom prototype rejected");
  const extraItems = [qaItem()];
  extraItems.extra = 1;
  assert.equal(promoted(qaDoc({ review: qaReview({ items: extraItems }) })), false, "array with extra own property rejected");
  const hiddenItems = [qaItem()];
  Object.defineProperty(hiddenItems, "hidden", { value: 1, enumerable: false, configurable: true });
  assert.equal(promoted(qaDoc({ review: qaReview({ items: hiddenItems }) })), false, "array with non-enumerable extra key rejected");
  const symbolItems = [qaItem()];
  symbolItems[Symbol("arr")] = 1;
  assert.equal(promoted(qaDoc({ review: qaReview({ items: symbolItems }) })), false, "array with symbol own key rejected");
  // topics containers: custom prototype, hidden, symbol, Array subclass, array extras
  {
    const topics = Object.assign(Object.create({ inherited: 1 }), { "qa-1": { title: "x" } });
    assert.equal(promoted(qaDoc({ topics })), false, "topics object custom prototype rejected");
    const hiddenTopics = [{ title: "x" }];
    Object.defineProperty(hiddenTopics[0], "hidden", { value: 1, enumerable: false, configurable: true });
    assert.equal(promoted(qaDoc({ topics: hiddenTopics })), false, "topics hidden object key rejected");
    const symbolTopics = [{ title: "x" }];
    symbolTopics[0][Symbol("topic-symbol")] = 1;
    assert.equal(promoted(qaDoc({ topics: symbolTopics })), false, "topics symbol key rejected");
    const subTopics = new ItemsSubclass();
    subTopics.push({ title: "x" });
    assert.equal(promoted(qaDoc({ topics: subTopics })), false, "topics Array subclass rejected");
    const extraTopics = [{ title: "x" }];
    extraTopics.extra = 1;
    assert.equal(promoted(qaDoc({ topics: extraTopics })), false, "topics array extra property rejected");
  }
  // light summary strict boundary rejects the same hidden/symbol/subclass/extra shapes
  const validSummary = { source: "qa-v1", items: [{ unreadAssistant: true, awaitingExpiresAt: null }] };
  assert.ok(qa.parseWorkbenchReviewSummary(validSummary));
  const hiddenSummary = { source: "qa-v1", items: validSummary.items };
  Object.defineProperty(hiddenSummary, "hidden", { value: 1, enumerable: false, configurable: true });
  assert.equal(qa.parseWorkbenchReviewSummary(hiddenSummary), null, "summary hidden key rejected");
  const symbolSummary = { source: "qa-v1", items: validSummary.items };
  symbolSummary[Symbol("sum")] = 1;
  assert.equal(qa.parseWorkbenchReviewSummary(symbolSummary), null, "summary symbol key rejected");
  const subclassSummaryItems = new ItemsSubclass();
  subclassSummaryItems.push({ unreadAssistant: true, awaitingExpiresAt: null });
  assert.equal(qa.parseWorkbenchReviewSummary({ source: "qa-v1", items: subclassSummaryItems }), null, "summary Array subclass rejected");
  const extraSummaryItems = [{ unreadAssistant: true, awaitingExpiresAt: null }];
  extraSummaryItems.extra = 1;
  assert.equal(qa.parseWorkbenchReviewSummary({ source: "qa-v1", items: extraSummaryItems }), null, "summary array extra property rejected");
  const hiddenSummaryItem = { unreadAssistant: true, awaitingExpiresAt: null };
  Object.defineProperty(hiddenSummaryItem, "hidden", { value: 1, enumerable: false, configurable: true });
  assert.equal(qa.parseWorkbenchReviewSummary({ source: "qa-v1", items: [hiddenSummaryItem] }), null, "summary hidden item key rejected");
  // light encode of corrupt/prototype-polluted doc emits nothing and never falls back to legacy
  {
    const hiddenDoc = actionableDoc();
    Object.defineProperty(hiddenDoc, "hidden", { value: 1, enumerable: false, configurable: true });
    const legacyMeta = { [QA_KEY]: hiddenDoc, "session-workbench-choices": legacyLegacy() };
    const wire = JSON.parse(sessionModel.encodeSessionGroup(lightAgent("h1", "w1", "a1", { metadata: legacyMeta })).title);
    assert.equal(wire.workbenchReview, undefined, "hidden-key doc yields no wire summary");
    assert.equal(wire.pendingChoices, undefined, "new key present corrupt never leaks legacy choices into wire");
  }
  // global prototype pollution (string + symbol on Object.prototype, string on Array.prototype) blocks promotion/encoding
  const pollutionSymbol = Symbol.for("r147-r2-polluted-symbol");
  try {
    Object.defineProperty(Object.prototype, pollutionSymbol, { value: 1, enumerable: true, configurable: true, writable: true });
    assert.equal(promoted(actionableDoc()), false, "enumerable Symbol on Object.prototype is fail-closed");
    const wire = JSON.parse(sessionModel.encodeSessionGroup(lightAgent("h1", "w1", "a1", { metadata: { [QA_KEY]: actionableDoc() } })).title);
    assert.equal(wire.workbenchReview, undefined, "polluted Object.prototype emits no wire summary");
    delete Object.prototype[pollutionSymbol];
  } finally {
    delete Object.prototype[pollutionSymbol];
  }
  try {
    Object.defineProperty(Object.prototype, "r147R2PollutedString", { value: 1, enumerable: true, configurable: true, writable: true });
    assert.equal(promoted(actionableDoc()), false, "enumerable string on Object.prototype is fail-closed");
    const legacyWire = JSON.parse(sessionModel.encodeSessionGroup(lightAgent("h1", "w1", "a1", { metadata: { [ANSWERS_KEY]: legacyAnswersDoc({ "qa-1": legacyAnswer("qa-1") }) } })).title);
    assert.equal(legacyWire.workbenchReview, undefined, "polluted Object.prototype never falls back to legacy encode");
    assert.equal(legacyWire.pendingChoices, undefined);
  } finally {
    delete Object.prototype.r147R2PollutedString;
  }
  try {
    Object.defineProperty(Array.prototype, "r147R2PollutedArray", { value: 1, enumerable: true, configurable: true, writable: true });
    assert.equal(promoted(actionableDoc()), false, "enumerable key on Array.prototype is fail-closed");
    delete Array.prototype.r147R2PollutedArray;
  } finally {
    delete Array.prototype.r147R2PollutedArray;
  }
  assert.equal(promoted(actionableDoc()), true, "valid plain docs still promote after pollution cleanup");
});

test("R147 r2 R147-03: malformed light-wire workbenchReview (incl explicit null) keeps invalid sentinel — decorate never promotes, directory never arms expiry, pendingChoices never fallback", () => {
  const base = JSON.parse(sessionModel.encodeSessionGroup(lightAgent("h1", "w1", "a1", { metadata: {} })).title);
  const malformed = [
    null,
    "qa-v1",
    [],
    {},
    { source: "qa-v2", items: [] },
    { source: "qa-v1" },
    { source: "qa-v1", items: {} },
    { source: "legacy", items: "bad" },
    { source: "qa-v1", items: [null] },
    { source: "qa-v1", items: [{ unreadAssistant: true }] },
    { source: "qa-v1", items: [{ unreadAssistant: "true", awaitingExpiresAt: null }] },
    { source: "qa-v1", items: [{ unreadAssistant: true, awaitingExpiresAt: -1 }] },
    { source: "legacy", items: [{ unreadAssistant: false, awaitingExpiresAt: 1.5 }] },
    { source: "legacy", items: [{ unreadAssistant: false, awaitingExpiresAt: "60000" }] },
    { source: "qa-v1", items: [{ unreadAssistant: true, awaitingExpiresAt: null, extra: 1 }] },
    { source: "qa-v1", items: Array.from({ length: 41 }, () => ({ unreadAssistant: true, awaitingExpiresAt: null })) },
    { source: "qa-v1", items: [], hidden: true },
  ];
  for (const [index, bad] of malformed.entries()) {
    const title = JSON.stringify({ ...base, pendingChoices: { expiresAt: [NOW + 60_000] }, workbenchReview: bad });
    const row = sessionModel.decodeSessionSnapshot(title);
    assert.ok(row, `malformed[${index}]: row stays usable`);
    assert.equal(row.id, "a1");
    assert.equal(row.workbenchReview, undefined, `malformed[${index}]: no usable summary`);
    assert.equal(row.workbenchReviewStatus, "invalid", `malformed[${index}]: explicit invalid sentinel retained`);
    const [decorated] = sessionModel.decorateSessionStates([row], null, null, NOW);
    assert.equal(sessionModel.sessionStateBucket(decorated), "running", `malformed[${index}]: never promotes needs_input`);
    const clock = createFakeClock(NOW);
    const directory = new official.OfficialAgentStateDirectory({ getClient: () => ({ agents: { list: async () => { throw new Error("offline"); } } }), scheduler: clock.scheduler, now: clock.now });
    directory.setLightStates(new Map([[official.agentStateKey(row.hostId, row.id), {
      updatedAt: row.updatedAt ?? row.lastActivityAt,
      pendingChoices: row.pendingChoices ?? null,
      workbenchReview: row.workbenchReview ?? null,
      workbenchReviewStatus: row.workbenchReviewStatus,
    }]]));
    assert.deepEqual(clock.pendingDelays(), [], `malformed[${index}]: directory never arms legacy expiry for invalid summary`);
    assert.equal(clock.pendingCount(), 0);
    directory.dispose();
  }

  // Only a completely absent workbenchReview key keeps the legacy pendingChoices compatibility path.
  const legacyWire = sessionModel.decodeSessionSnapshot(JSON.stringify({ ...base, pendingChoices: { expiresAt: [NOW + 60_000] } }));
  assert.equal(Object.prototype.hasOwnProperty.call(base, "workbenchReview"), false, "encode of empty metadata omits workbenchReview entirely");
  assert.equal(legacyWire.workbenchReviewStatus, undefined);
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([legacyWire], null, null, NOW)[0]), "needs_confirm", "absent new key legacy pendingChoices still promotes");
  const clock = createFakeClock(NOW);
  const directory = new official.OfficialAgentStateDirectory({ getClient: () => ({ agents: { list: async () => { throw new Error("offline"); } } }), scheduler: clock.scheduler, now: clock.now });
  directory.setLightStates(new Map([[official.agentStateKey(legacyWire.hostId, legacyWire.id), { updatedAt: legacyWire.updatedAt, pendingChoices: legacyWire.pendingChoices, workbenchReview: null, workbenchReviewStatus: legacyWire.workbenchReviewStatus }]]));
  assert.deepEqual(clock.pendingDelays(), [60_000], "absent new key legacy pendingChoices still arms one expiry timer");
  directory.dispose();
  // Valid new summaries never get the invalid sentinel.
  const validRow = sessionModel.decodeSessionSnapshot(JSON.stringify({ ...base, workbenchReview: { source: "qa-v1", items: [{ unreadAssistant: true, awaitingExpiresAt: null }] } }));
  assert.equal(validRow.workbenchReviewStatus, undefined);
  assert.deepEqual(validRow.workbenchReview, { source: "qa-v1", items: [{ unreadAssistant: true, awaitingExpiresAt: null }] });
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([validRow], null, null, NOW)[0]), "needs_confirm");
});

test("R147 r2 suggestion: 41+ unread legacy qa-answers stay actionable and identical on complete/light wire/decorate/directory (no silent 40-item truncation)", () => {
  const items = {};
  for (let index = 1; index <= 41; index += 1) items[`qa-${index}`] = legacyAnswer(`qa-${index}`, { read: false, readAt: null });
  const doc = legacyAnswersDoc(items);
  const complete = completeAgent("a1", { metadata: { [ANSWERS_KEY]: doc } });
  const completeStatus = official.workbenchReviewStatus(complete, NOW);
  assert.deepEqual({ ...completeStatus }, { actionable: true, pendingCount: 0, unreadCount: 41, actionableCount: 41, earliestExpiresAt: null });
  const light = lightAgent("h1", "w1", "a1", { metadata: { [ANSWERS_KEY]: doc } });
  const wire = JSON.parse(sessionModel.encodeSessionGroup(light).title);
  assert.equal(wire.pendingChoices, undefined);
  assert.equal(wire.workbenchReview.source, "legacy");
  assert.equal(wire.workbenchReview.items.length, 41, "all 41 legacy unread items survive the light wire summary");
  assert.ok(wire.workbenchReview.items.every((item) => item.unreadAssistant === true && item.awaitingExpiresAt === null));
  const row = sessionModel.decodeSessionSnapshot(JSON.stringify(wire));
  assert.equal(row.workbenchReviewStatus, undefined, "valid legacy 41-item summary is not treated as malformed");
  assert.equal(row.workbenchReview.items.length, 41);
  const lightStatus = qa.workbenchReviewStatusFromSummary(row.workbenchReview, NOW);
  assert.deepEqual({ ...lightStatus }, { ...completeStatus }, "light summary counts/actionable match complete path exactly");
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([row], null, null, NOW)[0]), "needs_confirm", "light-only 41 unread promotes");
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([row], new Map([[official.agentStateKey("h1", "a1"), complete]]), new Set(["h1"]), NOW)[0]), "needs_confirm", "complete+live authoritative path promotes the same");
  const clock = createFakeClock(NOW);
  const directory = new official.OfficialAgentStateDirectory({ getClient: () => ({ agents: { list: async () => { throw new Error("offline"); } } }), scheduler: clock.scheduler, now: clock.now });
  directory.setLightStates(new Map([[official.agentStateKey("h1", "a1"), { updatedAt: row.updatedAt, pendingChoices: row.pendingChoices ?? null, workbenchReview: row.workbenchReview ?? null, workbenchReviewStatus: row.workbenchReviewStatus }]]));
  assert.deepEqual(clock.pendingDelays(), [], "41 pure-blue legacy unread items arm no expiry timer, matching complete path");
  directory.dispose();
  // QA v1 itself remains strictly capped at 40 items.
  const qa41 = qaDoc({ review: qaReview({ items: Array.from({ length: 41 }, (_, i) => qaItem(`qa-${i + 1}`)) }) });
  assert.equal(official.hasWorkbenchReview(completeAgent("a1", { metadata: { [QA_KEY]: qa41 } }), NOW), false, "QA v1 review still rejects >40 items");
});
