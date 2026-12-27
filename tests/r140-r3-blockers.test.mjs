/**
 * R140 r3 — blockers found by independent 242-RWS-r140-rev r2 review:
 *   1. CHANGELOG line 5 must be a strict standalone top-level version heading that
 *      scripts/release.mjs accepts: `## Unreleased` during development, or the promoted
 *      `## vX.Y.Z（YYYY-MM-DD）` release heading after release.mjs runs on the target tree.
 *   2. Node must reject EVERY JS Proxy (not only arrays) fail-closed before
 *      touching a single trap; ordinary objects must mirror Zod 4.6.7
 *      `$ZodObjectJIT` get-then-`key in obj` presence/default/optional rules.
 *   3. Ordinary non-Proxy arrays must mirror real Zod `$ZodArray` live loop
 *      timing (push/replace/shrink/grow/hole/unbounded getter), not an
 *      eager pre-copied snapshot. Only maxItems guards unbounded growth.
 *
 * Every stateful fixture is produced by a FRESH factory for the RWS call and
 * another FRESH factory for the real cross-repo oracle call, so getters that
 * mutate on read are never consumed twice. Explicit expectations always run;
 * real session-workbench v0.7.4 + zod 4.6.7 comparisons run when available.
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
  console.log(`[R140 r3 oracle] REAL session-workbench v${oracle.version} + zod ${oracle.zodVersion} loaded from ${oracle.root}`);
} else {
  console.log(`[R140 r3 oracle] real checkout unavailable (${oracle.reason}); deterministic r3 matrices still run in full`);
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
function fullStatus(owner, doc, now = NOW) {
  return official.pendingUserChoicesStatus(completeAgent(owner, { metadata: { [KEY]: doc } }), now);
}
/**
 * Assert explicit expected status on one fresh fixture, then compare with real
 * session-workbench on another fresh fixture. `makeDoc` must return a new
 * stateful document every call.
 */
function assertLive(name, makeDoc, { count, earliest = null, owner = "agent-1", now = NOW, checkOracle = true } = {}) {
  const actual = fullStatus(owner, makeDoc(), now);
  assert.equal(actual.pending, count > 0, `${name}: pending`);
  assert.equal(actual.count, count, `${name}: pending count`);
  assert.equal(actual.earliestExpiresAt, earliest, `${name}: earliest expiry`);
  if (checkOracle && oracle.available) {
    const expected = oracle.summarizePendingChoices(makeDoc(), now, owner);
    assert.deepEqual(
      { pending: actual.pending, count: actual.count, earliestExpiresAt: actual.earliestExpiresAt },
      { pending: expected.count > 0, count: expected.count, earliestExpiresAt: expected.earliestExpiresAt },
      `${name}: real session-workbench v${oracle.version} + zod ${oracle.zodVersion} differential`,
    );
  }
  return actual;
}
function assertLiveLight(name, makeDoc, expectedExpiries, owner = "agent-1") {
  const group = sessionModel.encodeSessionGroup(lightAgent("h1", "w1", owner, { metadata: { [KEY]: makeDoc() } }));
  const row = sessionModel.decodeSessionSnapshot(group.title);
  assert.ok(row);
  if (expectedExpiries === undefined) {
    assert.equal(row.pendingChoices, undefined, `${name}: light summary absent`);
  } else {
    assert.deepEqual(row.pendingChoices, { expiresAt: expectedExpiries }, `${name}: light summary expiries`);
  }
  if (oracle.available) {
    const allOpen = oracle.summarizePendingChoices(makeDoc(), -1, owner);
    if (expectedExpiries === undefined) assert.equal(allOpen.count, 0, `${name}: oracle light absent`);
    else {
      assert.equal(allOpen.count, expectedExpiries.length, `${name}: oracle light count`);
      assert.equal(allOpen.earliestExpiresAt, Math.min(...expectedExpiries), `${name}: oracle light earliest`);
    }
  }
}
/** Define an own enumerable accessor that reads once, deletes itself, then returns value. */
function selfDeleting(target, key, value) {
  Object.defineProperty(target, key, {
    enumerable: true,
    configurable: true,
    get() {
      delete target[key];
      return value;
    },
  });
  return target;
}
function item(id, over = {}) {
  return { id, label: "继续", ...over };
}
function action(id, over = {}) {
  return { id, label: "提交", ...over };
}
function liveDoc({ items, groups = [], actions = [action("submit")] } = {}) {
  return baseDoc({ cards: { "card-1": baseCard({ items: items ?? [item("yes")], groups, actions }) } });
}
/** Card array getter that on each live read pushes another accessor-backed valid item. */
function unboundedItems(onRead) {
  const items = [];
  const grow = () => {
    const next = items.length;
    items.push(item(`g${next}`));
    Object.defineProperty(items, next, { enumerable: true, configurable: true, get: grow });
    onRead();
    return item(`g${next - 1}`);
  };
  items.length = 1;
  Object.defineProperty(items, "0", { enumerable: true, configurable: true, get: grow });
  return items;
}
function unboundedActions(onRead) {
  const actions = [];
  const grow = () => {
    const next = actions.length;
    actions.push(action(`a${next}`));
    Object.defineProperty(actions, next, { enumerable: true, configurable: true, get: grow });
    onRead();
    return action(`a${next - 1}`);
  };
  actions.length = 1;
  Object.defineProperty(actions, "0", { enumerable: true, configurable: true, get: grow });
  return actions;
}

// ---------------------------------------------------------------------------
// BLOCKER 1 — strict Unreleased heading accepted by scripts/release.mjs.
// ---------------------------------------------------------------------------
test("R140 r3 changelog: CHANGELOG line 5 is a strict standalone top-level version heading (## Unreleased or release-promoted ## vX.Y.Z（date）) accepted by release.mjs", () => {
  const text = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
  const lines = text.split(/\r?\n/);
  const topHeading = lines[4];
  assert.equal(/[ \t]+$/.test(topHeading), false, "no trailing whitespace on the top version heading");
  // release.mjs rewrites only a strict standalone `## Unreleased` to `## vX.Y.Z（YYYY-MM-DD）` on the
  // materialized target tree before gates run. Both states must keep the heading at line 5, at level ##,
  // with no annotation; after promotion the released heading must also name package.json's version.
  const released = /^## v(\d+\.\d+\.\d+)（(\d{4}-\d{2}-\d{2})）$/.exec(topHeading ?? "");
  if (topHeading === "## Unreleased") {
    const unreleased = /^(#{2,3})[ \t]+Unreleased[ \t]*$/mi;
    const match = unreleased.exec(text);
    assert.ok(match, "scripts/release.mjs strict Unreleased regex must match");
    assert.equal(match[1], "##");
    assert.equal(match[0], "## Unreleased");
  } else {
    assert.ok(released, "CHANGELOG line 5 must be a strict standalone ## Unreleased or promoted ## vX.Y.Z（date） heading");
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    assert.equal(released[1], pkg.version, "promoted release heading version must equal package.json version");
    assert.equal(topHeading, `## v${pkg.version}（${released[2]}）`, "promoted heading preserves the exact release.mjs format");
  }
  // r1/r2 history content below the heading stays present in both states.
  assert.ok(text.includes("### 242-A2 全量深审 R1~R7 一次性根治"));
  assert.ok(text.includes("### 242-RWS-r140 r2 集中收口"));
  // The release script itself still carries the exact Unreleased regex and promotion format we mirror.
  const release = readFileSync(new URL("../scripts/release.mjs", import.meta.url), "utf8");
  assert.ok(release.includes("const unreleased = /^(#{2,3})[ \\t]+Unreleased[ \\t]*$/mi;"));
  assert.ok(release.includes("level + ' v' + version + '（' + date + '）'"));
});

// ---------------------------------------------------------------------------
// BLOCKER 2a — every JS Proxy rejected fail-closed before ANY trap is touched.
// ---------------------------------------------------------------------------
test("R140 r3 proxy matrix: any Proxy at complete/metadata/doc/cards/card/group/item/action/submission/resolved/array positions is rejected with zero trap reads", () => {
  const positions = [];
  const add = (name, makeComplete) => positions.push({ name, makeComplete });

  add("complete snapshot Proxy", () => {
    const { proxy, hits } = trapProxy(completeAgent("agent-1", { metadata: { [KEY]: baseDoc() } }));
    return { complete: proxy, hits };
  });
  add("metadata Proxy", () => {
    const { proxy, hits } = trapProxy({ [KEY]: baseDoc() });
    return { complete: completeAgent("agent-1", { metadata: proxy }), hits };
  });
  add("doc Proxy", () => {
    const { proxy, hits } = trapProxy(baseDoc());
    return { complete: completeAgent("agent-1", { metadata: { [KEY]: proxy } }), hits };
  });
  add("cards container Proxy", () => {
    const { proxy, hits } = trapProxy({ "card-1": baseCard() });
    return { complete: completeWithDoc(baseDoc({ cards: proxy })), hits };
  });
  add("card Proxy", () => {
    const { proxy, hits } = trapProxy(baseCard());
    return { complete: completeWithDoc(baseDoc({ cards: { "card-1": proxy } })), hits };
  });
  add("nested cards sibling Proxy", () => {
    const { proxy, hits } = trapProxy(baseCard({ expiresAt: NOW + 120_000 }));
    return {
      complete: completeWithDoc(baseDoc({ cards: { good: baseCard({ cardId: "good" }), bad: proxy } })),
      hits,
    };
  });
  add("group Proxy", () => {
    const { proxy, hits } = trapProxy({ id: "g1", label: "分组" });
    return { complete: completeWithDoc(baseDoc({ cards: { "card-1": baseCard({ groups: [proxy] }) } })), hits };
  });
  add("item Proxy", () => {
    const { proxy, hits } = trapProxy(item("yes"));
    return { complete: completeWithDoc(baseDoc({ cards: { "card-1": baseCard({ items: [proxy] }) } })), hits };
  });
  add("action Proxy", () => {
    const { proxy, hits } = trapProxy(action("submit"));
    return { complete: completeWithDoc(baseDoc({ cards: { "card-1": baseCard({ actions: [proxy] }) } })), hits };
  });
  add("submission Proxy", () => {
    const { proxy, hits } = trapProxy({
      action: "submit",
      selectedIds: ["yes"],
      messageId: "m1",
      submittedAt: NOW,
      sendFailed: false,
    });
    return { complete: completeWithDoc(baseDoc({ cards: { "card-1": baseCard({ submission: proxy }) } })), hits };
  });
  add("resolved Proxy", () => {
    const { proxy, hits } = trapProxy({ at: NOW - 1, reason: "withdrawn" });
    return { complete: completeWithDoc(baseDoc({ cards: { "card-1": baseCard({ resolved: proxy }) } })), hits };
  });
  add("groups array Proxy", () => {
    const { proxy, hits } = trapProxy([]);
    return { complete: completeWithDoc(baseDoc({ cards: { "card-1": baseCard({ groups: proxy }) } })), hits };
  });
  add("items array Proxy", () => {
    const { proxy, hits } = trapProxy([item("yes")]);
    return { complete: completeWithDoc(baseDoc({ cards: { "card-1": baseCard({ items: proxy }) } })), hits };
  });
  add("actions array Proxy", () => {
    const { proxy, hits } = trapProxy([action("submit")]);
    return { complete: completeWithDoc(baseDoc({ cards: { "card-1": baseCard({ actions: proxy }) } })), hits };
  });
  add("selectedIds array Proxy", () => {
    const { proxy, hits } = trapProxy(["yes"]);
    const submission = { action: "submit", selectedIds: proxy, messageId: "m1", submittedAt: NOW, sendFailed: false };
    return { complete: completeWithDoc(baseDoc({ cards: { "card-1": baseCard({ submission }) } })), hits };
  });

  for (const { name, makeComplete } of positions) {
    const { complete, hits } = makeComplete();
    const actual = official.pendingUserChoicesStatus(complete, NOW);
    assert.deepEqual(actual, { pending: false, count: 0, earliestExpiresAt: null }, `${name}: fail-closed status`);
    assert.deepEqual(hits, [], `${name}: zero get/has/ownKeys/descriptor/prototype traps`);
    assert.equal(official.summarizePendingUserChoices(complete), null, `${name}: light summary fail-closed`);
    assert.deepEqual(hits, [], `${name}: still zero traps after light summary`);
  }
});

function completeWithDoc(doc) {
  return completeAgent("agent-1", { metadata: { [KEY]: doc } });
}
/**
 * Proxy with recording traps for get/has/ownKeys/getOwnPropertyDescriptor/
 * getPrototypeOf/set/deleteProperty. Its `has` trap deliberately lies for
 * every key (returns false) while `get` returns the target's valid values, so
 * a non-Proxy-aware implementation would follow forged presence or touch a
 * trap. isProxy must reject it at entry with all counters still zero.
 */
function trapProxy(target) {
  const hits = [];
  const handler = {
    get(t, prop, receiver) {
      hits.push(`get:${String(prop)}`);
      return Reflect.get(t, prop, receiver);
    },
    has(t, prop) {
      hits.push(`has:${String(prop)}`);
      return false;
    },
    ownKeys(t) {
      hits.push("ownKeys");
      return Reflect.ownKeys(t);
    },
    getOwnPropertyDescriptor(t, prop) {
      hits.push(`getOwnPropertyDescriptor:${String(prop)}`);
      return Reflect.getOwnPropertyDescriptor(t, prop);
    },
    getPrototypeOf(t) {
      hits.push("getPrototypeOf");
      return Reflect.getPrototypeOf(t);
    },
    set(t, prop, value) {
      hits.push(`set:${String(prop)}`);
      return Reflect.set(t, prop, value);
    },
    deleteProperty(t, prop) {
      hits.push(`deleteProperty:${String(prop)}`);
      return Reflect.deleteProperty(t, prop);
    },
  };
  const proxy = new Proxy(target, handler);
  return { proxy, hits };
}

// ---------------------------------------------------------------------------
// BLOCKER 2b — ordinary objects mirror Zod $ZodObjectJIT presence semantics.
// ---------------------------------------------------------------------------
test("R140 r3 presence: ordinary non-Proxy strict objects mirror Zod get-then-key-in semantics for all 7 shapes (nonoptional reject, optional absent ignores forged value, defaults use get value)", () => {
  // --- nonoptional getters that delete themselves after returning a valid value -> Zod invalid ---
  const requiredCases = [];
  const addRequired = (name, buildValue, targets) => {
    for (const target of targets) {
      requiredCases.push({
        name: `${name}.${target.key}`,
        make: () => {
          const { holder, docFrom } = buildValue();
          selfDeleting(holder, target.key, target.value(holder));
          return docFrom(holder);
        },
      });
    }
  };
  addRequired("doc", () => {
    const doc = baseDoc();
    return { holder: doc, docFrom: (d) => d };
  }, [
    { key: "version", value: () => 1 },
    { key: "agentId", value: () => "agent-1" },
    { key: "nextSeq", value: () => 2 },
    { key: "archivedAt", value: () => null },
    { key: "updatedAt", value: () => NOW - 60_000 },
    { key: "cards", value: () => ({ "card-1": baseCard() }) },
  ]);
  addRequired("card", () => {
    const doc = baseDoc();
    const card = baseCard();
    doc.cards = { "card-1": card };
    return { holder: card, docFrom: () => doc };
  }, [
    { key: "cardId", value: () => "card-1" },
    { key: "inputKey", value: () => "确认发布" },
    { key: "title", value: () => "确认发布" },
    { key: "groups", value: () => [] },
    { key: "items", value: () => [item("yes")] },
    { key: "actions", value: () => [action("submit")] },
    { key: "createdAt", value: () => NOW - 60_000 },
    { key: "expiresAt", value: () => NOW + 60_000 },
    { key: "submission", value: () => null },
  ]);
  addRequired("group", () => {
    const group = { id: "g1", label: "分组" };
    const doc = baseDoc({ cards: { "card-1": baseCard({ groups: [group] }) } });
    return { holder: group, docFrom: () => doc };
  }, [
    { key: "id", value: () => "g1" },
    { key: "label", value: () => "分组" },
  ]);
  addRequired("item", () => {
    const entry = item("yes");
    const doc = baseDoc({ cards: { "card-1": baseCard({ items: [entry] }) } });
    return { holder: entry, docFrom: () => doc };
  }, [
    { key: "id", value: () => "yes" },
    { key: "label", value: () => "继续" },
  ]);
  addRequired("action", () => {
    const entry = action("submit");
    const doc = baseDoc({ cards: { "card-1": baseCard({ actions: [entry] }) } });
    return { holder: entry, docFrom: () => doc };
  }, [
    { key: "id", value: () => "submit" },
    { key: "label", value: () => "提交" },
  ]);
  addRequired("submission+base", () => {
    const submission = {
      action: "submit",
      selectedIds: ["yes"],
      messageId: "m1",
      submittedAt: NOW,
      sendFailed: false,
    };
    const doc = baseDoc({
      cards: {
        base: baseCard({ cardId: "base" }),
        target: baseCard({ cardId: "target", submission }),
      },
    });
    return { holder: submission, docFrom: () => doc };
  }, [
    { key: "action", value: () => "submit" },
    { key: "selectedIds", value: () => ["yes"] },
    { key: "messageId", value: () => "m1" },
    { key: "submittedAt", value: () => NOW },
    { key: "sendFailed", value: () => false },
  ]);
  addRequired("resolved+base", () => {
    const resolved = { at: NOW - 1, reason: "withdrawn" };
    const doc = baseDoc({
      cards: {
        base: baseCard({ cardId: "base" }),
        target: baseCard({ cardId: "target", resolved }),
      },
    });
    return { holder: resolved, docFrom: () => doc };
  }, [
    { key: "at", value: () => NOW - 1 },
    { key: "reason", value: () => "withdrawn" },
  ]);
  for (const { name, make } of requiredCases) {
    assertLive(`nonoptional self-deleting getter ${name} -> invalid whole doc`, make, { count: 0 });
  }

  // --- optional fields: absent after get -> missing path, errors from forged return ignored, value dropped ---
  assertLive("optional card.hint self-deleting invalid forged 123 -> absent ignored, pending kept", () => {
    const card = baseCard();
    selfDeleting(card, "hint", 123);
    return baseDoc({ cards: { "card-1": card } });
  }, { count: 1, earliest: NOW + 60_000 });
  assertLive("optional card.hint self-deleting valid string -> absent dropped, pending kept", () => {
    const card = baseCard();
    selfDeleting(card, "hint", "提示");
    return baseDoc({ cards: { "card-1": card } });
  }, { count: 1, earliest: NOW + 60_000 });
  assertLive("optional card.resolved self-deleting valid object -> dropped, card remains pending + base pending", () => {
    const doc = baseDoc({
      cards: {
        base: baseCard({ cardId: "base" }),
        target: baseCard({ cardId: "target" }),
      },
    });
    const target = doc.cards.target;
    delete target.resolved;
    selfDeleting(target, "resolved", { at: NOW - 1, reason: "withdrawn" });
    return doc;
  }, { count: 2, earliest: NOW + 60_000 });
  assertLive("optional card.notePlaceholder self-deleting invalid forged object -> ignored", () => {
    const card = baseCard();
    selfDeleting(card, "notePlaceholder", { forged: true });
    return baseDoc({ cards: { "card-1": card } });
  }, { count: 1, earliest: NOW + 60_000 });
  assertLive("optional card.noteRequired self-deleting invalid forged string -> ignored", () => {
    const card = baseCard();
    selfDeleting(card, "noteRequired", "not-boolean");
    return baseDoc({ cards: { "card-1": card } });
  }, { count: 1, earliest: NOW + 60_000 });
  assertLive("optional item.description self-deleting invalid forged 123 -> ignored", () => {
    const entry = item("yes");
    selfDeleting(entry, "description", 123);
    return baseDoc({ cards: { "card-1": baseCard({ items: [entry] }) } });
  }, { count: 1, earliest: NOW + 60_000 });
  assertLive("optional item.recommended self-deleting invalid forged string -> ignored", () => {
    const entry = item("yes");
    selfDeleting(entry, "recommended", "yes");
    return baseDoc({ cards: { "card-1": baseCard({ items: [entry] }) } });
  }, { count: 1, earliest: NOW + 60_000 });
  assertLive("optional item.groupId self-deleting invalid forged 123 -> ignored", () => {
    const entry = item("yes");
    selfDeleting(entry, "groupId", 123);
    return baseDoc({ cards: { "card-1": baseCard({ items: [entry] }) } });
  }, { count: 1, earliest: NOW + 60_000 });
  assertLive("optional item.defaultChecked self-deleting invalid forged string -> ignored", () => {
    const entry = item("yes");
    selfDeleting(entry, "defaultChecked", "true");
    return baseDoc({ cards: { "card-1": baseCard({ items: [entry] }) } });
  }, { count: 1, earliest: NOW + 60_000 });
  assertLive("optional action.kind self-deleting invalid forged 123 -> ignored", () => {
    const entry = action("submit");
    selfDeleting(entry, "kind", 123);
    return baseDoc({ cards: { "card-1": baseCard({ actions: [entry] }) } });
  }, { count: 1, earliest: NOW + 60_000 });
  assertLive("optional action.submitsSelections self-deleting invalid forged string -> ignored", () => {
    const entry = action("submit");
    selfDeleting(entry, "submitsSelections", "yes");
    return baseDoc({ cards: { "card-1": baseCard({ actions: [entry] }) } });
  }, { count: 1, earliest: NOW + 60_000 });
  assertLive("optional submission.note self-deleting invalid forged object -> ignored, submitted valid + base pending", () => {
    const submission = {
      action: "submit",
      selectedIds: ["yes"],
      messageId: "m1",
      submittedAt: NOW,
      sendFailed: false,
    };
    selfDeleting(submission, "note", { forged: true });
    return baseDoc({
      cards: {
        base: baseCard({ cardId: "base" }),
        target: baseCard({ cardId: "target", submission }),
      },
    });
  }, { count: 1, earliest: NOW + 60_000 });
  assertLive("optional submission.delivery self-deleting invalid forged 123 -> ignored, submitted valid + base pending", () => {
    const submission = {
      action: "submit",
      selectedIds: ["yes"],
      messageId: "m1",
      submittedAt: NOW,
      sendFailed: false,
    };
    selfDeleting(submission, "delivery", 123);
    return baseDoc({
      cards: {
        base: baseCard({ cardId: "base" }),
        target: baseCard({ cardId: "target", submission }),
      },
    });
  }, { count: 1, earliest: NOW + 60_000 });
  assertLive("optional resolved.note self-deleting invalid forged 123 -> ignored, resolved valid + base pending", () => {
    const resolved = { at: NOW - 1, reason: "withdrawn" };
    selfDeleting(resolved, "note", 123);
    return baseDoc({
      cards: {
        base: baseCard({ cardId: "base" }),
        target: baseCard({ cardId: "target", resolved }),
      },
    });
  }, { count: 1, earliest: NOW + 60_000 });

  // --- defaulted fields: Zod reads once; undefined -> default, nonundefined is validated and used regardless of presence ---
  assertLive("default mode self-deleting valid 'single' -> get value used without presence check", () => {
    const card = baseCard();
    selfDeleting(card, "mode", "single");
    return baseDoc({ cards: { "card-1": card } });
  }, { count: 1, earliest: NOW + 60_000 });
  assertLive("default mode self-deleting undefined -> default multi valid", () => {
    const card = baseCard();
    selfDeleting(card, "mode", undefined);
    return baseDoc({ cards: { "card-1": card } });
  }, { count: 1, earliest: NOW + 60_000 });
  assertLive("default mode self-deleting invalid 123 -> inner validation rejects even though property absent", () => {
    const card = baseCard();
    selfDeleting(card, "mode", 123);
    return baseDoc({ cards: { "card-1": card } });
  }, { count: 0 });
  assertLive("default allowNote self-deleting undefined -> default false valid", () => {
    const card = baseCard();
    selfDeleting(card, "allowNote", undefined);
    return baseDoc({ cards: { "card-1": card } });
  }, { count: 1, earliest: NOW + 60_000 });
  assertLive("default allowNote self-deleting invalid string -> rejects", () => {
    const card = baseCard();
    selfDeleting(card, "allowNote", "false");
    return baseDoc({ cards: { "card-1": card } });
  }, { count: 0 });

  // --- present undefined is still "present" for optional/nullable, but nonoptional nullable still rejects undefined ---
  assertLive("required nullable archivedAt present undefined -> invalid", () => {
    const doc = baseDoc();
    doc.archivedAt = undefined;
    return doc;
  }, { count: 0 });
  assertLive("required nullable submission present undefined -> invalid", () => {
    const card = baseCard();
    card.submission = undefined;
    return baseDoc({ cards: { "card-1": card } });
  }, { count: 0 });
  assertLive("optional hint present undefined -> absent optional accepted", () => {
    const card = baseCard();
    card.hint = undefined;
    return baseDoc({ cards: { "card-1": card } });
  }, { count: 1, earliest: NOW + 60_000 });
});

// ---------------------------------------------------------------------------
// BLOCKER 3 — ordinary non-Proxy arrays: live Zod $ZodArray timing matrix.
// Each factory builds fresh arrays/accessors for RWS and for the real oracle.
// ---------------------------------------------------------------------------
test("R140 r3 live arrays: ordinary non-Proxy groups/items/actions/selectedIds mirror Zod push/replace/pop/shrink/grow-hole timing (full snapshot, light wire and real oracle)", () => {
  // items: array index getter pushes an invalid tail while returning a valid element.
  assertLive("items[0] index getter pushes invalid tail -> live loop visits tail -> invalid", () => {
    const items = [];
    items.length = 1;
    Object.defineProperty(items, "0", {
      enumerable: true,
      configurable: true,
      get() {
        items.push("bad-tail");
        return item("yes");
      },
    });
    return liveDoc({ items });
  }, { count: 0 });
  assertLiveLight("items[0] index getter pushes invalid tail -> light absent", () => {
    const items = [];
    items.length = 1;
    Object.defineProperty(items, "0", {
      enumerable: true,
      configurable: true,
      get() {
        items.push("bad-tail");
        return item("yes");
      },
    });
    return liveDoc({ items });
  }, undefined);
  // items: array index getter pushes a valid tail -> visited and accepted.
  assertLive("items[0] index getter pushes valid tail -> live loop visits and accepts tail", () => {
    const items = [];
    items.length = 1;
    Object.defineProperty(items, "0", {
      enumerable: true,
      configurable: true,
      get() {
        items.push(item("two"));
        return item("yes");
      },
    });
    return liveDoc({ items });
  }, { count: 1, earliest: NOW + 60_000 });
  // items: recursive element field getter pushes invalid tail during element validation.
  assertLive("items[0].label getter pushes invalid tail during validation -> visited -> invalid", () => {
    const items = [item("yes")];
    Object.defineProperty(items[0], "label", {
      enumerable: true,
      configurable: true,
      get() {
        items.push("bad-tail");
        return "继续";
      },
    });
    return liveDoc({ items });
  }, { count: 0 });
  // items: recursive element field getter pushes valid tail during validation.
  assertLive("items[0].label getter pushes valid tail during validation -> visited and accepted", () => {
    const items = [item("yes")];
    Object.defineProperty(items[0], "label", {
      enumerable: true,
      configurable: true,
      get() {
        items.push(item("two"));
        return "继续";
      },
    });
    return liveDoc({ items });
  }, { count: 1, earliest: NOW + 60_000 });
  // items: recursive element field getter replaces unvisited sibling with invalid.
  assertLive("items[0].label getter replaces sibling invalid during validation -> sibling read live -> invalid", () => {
    const items = [item("yes"), item("two")];
    Object.defineProperty(items[0], "label", {
      enumerable: true,
      configurable: true,
      get() {
        items[1] = "bad-sibling";
        return "继续";
      },
    });
    return liveDoc({ items });
  }, { count: 0 });
  // items: index getter replaces sibling before it is visited.
  assertLive("items[0] index getter replaces sibling invalid -> sibling read live -> invalid", () => {
    const items = [item("yes"), item("two")];
    Object.defineProperty(items, "0", {
      enumerable: true,
      configurable: true,
      get() {
        items[1] = "bad-sibling";
        return item("yes");
      },
    });
    return liveDoc({ items });
  }, { count: 0 });
  // items: recursive element field getter pops invalid unvisited tail -> live length shrinks -> accepted.
  assertLive("items[0].label getter pops invalid tail during validation -> unvisited tail discarded -> valid pending", () => {
    const items = [item("yes"), "bad-last"];
    Object.defineProperty(items[0], "label", {
      enumerable: true,
      configurable: true,
      get() {
        items.pop();
        return "继续";
      },
    });
    return liveDoc({ items });
  }, { count: 1, earliest: NOW + 60_000 });
  assertLiveLight("items[0].label getter pops invalid tail -> light summary kept", () => {
    const items = [item("yes"), "bad-last"];
    Object.defineProperty(items[0], "label", {
      enumerable: true,
      configurable: true,
      get() {
        items.pop();
        return "继续";
      },
    });
    return liveDoc({ items });
  }, [NOW + 60_000]);
  // items: index getter pops invalid unvisited tail -> accepted.
  assertLive("items[0] index getter pops invalid tail -> unvisited tail discarded -> valid pending", () => {
    const items = ["placeholder"];
    Object.defineProperty(items, "0", {
      enumerable: true,
      configurable: true,
      get() {
        items.pop();
        return item("yes");
      },
    });
    items.length = 2;
    items[1] = "bad-last";
    return liveDoc({ items });
  }, { count: 1, earliest: NOW + 60_000 });
  // items: index getter grows length creating trailing hole -> undefined element invalid.
  assertLive("items[0] index getter grows length creating trailing hole -> visited undefined -> invalid", () => {
    const items = [];
    items.length = 1;
    Object.defineProperty(items, "0", {
      enumerable: true,
      configurable: true,
      get() {
        items.length = 2;
        return item("yes");
      },
    });
    return liveDoc({ items });
  }, { count: 0 });
  // items: recursive element field getter grows length creating trailing hole.
  assertLive("items[0].label getter grows length creating trailing hole during validation -> invalid", () => {
    const items = [item("yes")];
    Object.defineProperty(items[0], "label", {
      enumerable: true,
      configurable: true,
      get() {
        items.length = 2;
        return "继续";
      },
    });
    return liveDoc({ items });
  }, { count: 0 });
  // groups: recursive label getter replaces unvisited sibling invalid.
  assertLive("groups[0].label getter replaces sibling invalid during validation -> live read sibling -> invalid", () => {
    const groups = [
      { id: "g1", label: "分组一" },
      { id: "g2", label: "分组二" },
    ];
    Object.defineProperty(groups[0], "label", {
      enumerable: true,
      configurable: true,
      get() {
        groups[1] = "bad-group";
        return "分组一";
      },
    });
    return liveDoc({ items: [item("yes")], groups });
  }, { count: 0 });
  // groups: index getter pushes invalid tail.
  assertLive("groups[0] index getter pushes invalid tail -> live loop visits tail -> invalid", () => {
    const groups = [{ id: "g1", label: "分组一" }];
    Object.defineProperty(groups, "0", {
      enumerable: true,
      configurable: true,
      get() {
        groups.push(123);
        return { id: "g1", label: "分组一" };
      },
    });
    return liveDoc({ items: [item("yes")], groups });
  }, { count: 0 });
  // actions: recursive label getter grows length creating trailing hole.
  assertLive("actions[0].label getter grows length creating trailing hole during validation -> invalid", () => {
    const actions = [action("submit")];
    Object.defineProperty(actions[0], "label", {
      enumerable: true,
      configurable: true,
      get() {
        actions.length = 2;
        return "提交";
      },
    });
    return liveDoc({ items: [item("yes")], actions });
  }, { count: 0 });
  // actions: index getter pushes invalid tail (within maxItems=4).
  assertLive("actions[0] index getter pushes invalid tail -> live loop visits tail -> invalid", () => {
    const actions = [action("submit")];
    Object.defineProperty(actions, "0", {
      enumerable: true,
      configurable: true,
      get() {
        actions.push("bad-action");
        return action("submit");
      },
    });
    return liveDoc({ items: [item("yes")], actions });
  }, { count: 0 });
  // selectedIds: index getter pushes empty string, making the submitted target invalid whole doc.
  const submittedDoc = (selectedIds) => baseDoc({
    cards: {
      base: baseCard({ cardId: "base" }),
      target: baseCard({
        cardId: "target",
        submission: {
          action: "submit",
          selectedIds,
          messageId: "m1",
          submittedAt: NOW,
          sendFailed: false,
        },
      }),
    },
  });
  assertLive("selectedIds[0] index getter pushes empty string -> live loop validates min(1) tail -> whole invalid (no phantom base-only success)", () => {
    const selectedIds = [];
    selectedIds.length = 1;
    Object.defineProperty(selectedIds, "0", {
      enumerable: true,
      configurable: true,
      get() {
        selectedIds.push("");
        return "yes";
      },
    });
    return submittedDoc(selectedIds);
  }, { count: 0 });
  // selectedIds: index getter pushes valid tail -> accepted submitted target + base pending.
  assertLive("selectedIds[0] index getter pushes valid tail -> live loop accepts both -> target submitted, base pending only", () => {
    const selectedIds = [];
    selectedIds.length = 1;
    Object.defineProperty(selectedIds, "0", {
      enumerable: true,
      configurable: true,
      get() {
        selectedIds.push("maybe");
        return "yes";
      },
    });
    return submittedDoc(selectedIds);
  }, { count: 1, earliest: NOW + 60_000 });
  // selectedIds: index getter pops invalid unvisited empty tail -> accepted submitted + base pending.
  assertLive("selectedIds[0] index getter pops invalid tail -> live length shrinks -> submitted valid, base pending only", () => {
    const selectedIds = ["placeholder"];
    Object.defineProperty(selectedIds, "0", {
      enumerable: true,
      configurable: true,
      get() {
        selectedIds.pop();
        return "yes";
      },
    });
    selectedIds.length = 2;
    selectedIds[1] = "";
    return submittedDoc(selectedIds);
  }, { count: 1, earliest: NOW + 60_000 });
  // selectedIds: recursive validation mutation cannot happen on primitive strings, but replace sibling via index getter is live.
  assertLive("selectedIds[0] index getter replaces sibling with empty -> live sibling invalid -> whole invalid", () => {
    const selectedIds = ["yes", "maybe"];
    Object.defineProperty(selectedIds, "0", {
      enumerable: true,
      configurable: true,
      get() {
        selectedIds[1] = "";
        return "yes";
      },
    });
    return submittedDoc(selectedIds);
  }, { count: 0 });
});

// ---------------------------------------------------------------------------
// BLOCKER 3b — hard maxItems guard for self-growing getters (no infinite loop).
// Real Zod itself has no such hard guard for an always-growing tail accessor,
// so these protected cases assert the approved fail-closed contract directly
// and deliberately do not invoke the real oracle (it would never terminate).
// ---------------------------------------------------------------------------
test("R140 r3 live arrays: unbounded self-growing ordinary array getters hard-stop fail-closed at maxItems without hanging", () => {
  let itemReads = 0;
  assertLive("items unbounded self-growing accessor stops at maxItems=50 and rejects", () => {
    itemReads = 0;
    return liveDoc({ items: unboundedItems(() => { itemReads += 1; }) });
  }, { count: 0, checkOracle: false });
  assert.equal(itemReads, 50, "items getter read exactly maxItems times before hard guard rejects length 51");

  let actionReads = 0;
  assertLive("actions unbounded self-growing accessor stops at maxItems=4 and rejects", () => {
    actionReads = 0;
    return liveDoc({ actions: unboundedActions(() => { actionReads += 1; }) });
  }, { count: 0, checkOracle: false });
  assert.equal(actionReads, 4, "actions getter read exactly maxItems=4 times before hard guard rejects length 5");

  // Entry length already over maxItems rejects before reading a single element.
  let entryReads = 0;
  const overfilled = new Array(51);
  Object.defineProperty(overfilled, "0", {
    enumerable: true,
    configurable: true,
    get() {
      entryReads += 1;
      return item("never");
    },
  });
  for (let index = 1; index < 51; index += 1) overfilled[index] = item(`fill${index}`);
  assertLive("items entry length 51 > maxItems=50 rejects immediately with zero element reads", () => {
    const items = new Array(51);
    for (let index = 1; index < 51; index += 1) items[index] = item(`fill${index}`);
    Object.defineProperty(items, "0", {
      enumerable: true,
      configurable: true,
      get() {
        entryReads += 1;
        return item("never");
      },
    });
    return liveDoc({ items });
  }, { count: 0, checkOracle: true });
  assert.equal(entryReads, 0, "over-limit entry must not touch index 0");

  // selectedIds has its own maxItems=50 hard guard.
  let selectedReads = 0;
  const growSelection = () => {
    const selectedIds = [];
    const grow = () => {
      const next = selectedIds.length;
      selectedIds.push("yes");
      Object.defineProperty(selectedIds, next, { enumerable: true, configurable: true, get: grow });
      selectedReads += 1;
      return "yes";
    };
    selectedIds.length = 1;
    Object.defineProperty(selectedIds, "0", { enumerable: true, configurable: true, get: grow });
    return selectedIds;
  };
  assertLive("selectedIds unbounded self-growing accessor stops at maxItems=50 and rejects whole doc", () => {
    selectedReads = 0;
    return baseDoc({
      cards: {
        base: baseCard({ cardId: "base" }),
        target: baseCard({
          cardId: "target",
          submission: {
            action: "submit",
            selectedIds: growSelection(),
            messageId: "m1",
            submittedAt: NOW,
            sendFailed: false,
          },
        }),
      },
    });
  }, { count: 0, checkOracle: false });
  assert.equal(selectedReads, 50, "selectedIds getter read exactly maxItems=50 times before hard guard rejects length 51");
});
