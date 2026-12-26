/**
 * R140 r4 — final blocker: Zod 4.6.7 `$ZodObjectJIT` / `handlePropertyResult`
 * presence (`key in obj`) runs AFTER nested/value validation:
 *   1. const raw = obj[key] once
 *   2. validate/parse raw fully (required directly; optional only when
 *      raw !== undefined); nested parsers may mutate the parent object
 *   3. const present = key in obj
 *      - required: !present rejects the whole document
 *      - optional: !present drops the parsed value and takes the missing /
 *        default path; Zod's optional-in/out branch actually ignores inner
 *        errors when the key is absent at this final check, so an invalid raw
 *        value whose parent key disappeared is treated as absent/valid too,
 *        while a still-present invalid raw value rejects. Every expectation
 *        below was measured against the real workbench + zod 4.6.7.
 *
 * Every stateful fixture comes from a fresh factory per implementation /
 * per oracle call. No Proxy is used in this file: ordinary objects/arrays
 * with accessor getters only.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as official from "../client/official-agent-state.ts";
import { SESSION_WORKBENCH_ORACLE as oracle } from "./r140-session-workbench-oracle.mjs";

const KEY = "session-workbench-choices";
const NOW = Date.parse("2026-12-24T12:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString();

if (oracle.available) {
  console.log(`[R140 r4 oracle] REAL session-workbench v${oracle.version} + zod ${oracle.zodVersion} loaded from ${oracle.root}`);
} else {
  console.log(`[R140 r4 oracle] real checkout unavailable (${oracle.reason}); deterministic presence-order expectations still run in full`);
}

function baseCard(over = {}) {
  return {
    cardId: "c",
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
function baseDoc(over = {}) {
  return {
    version: 1,
    agentId: "agent-1",
    nextSeq: 2,
    archivedAt: null,
    updatedAt: NOW - 60_000,
    cards: { c: baseCard() },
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
function fullStatus(doc) {
  return official.pendingUserChoicesStatus(completeAgent("agent-1", { metadata: { [KEY]: doc } }), NOW);
}
/** Assert explicit expectation on one fresh doc and compare another fresh doc with real oracle. */
function assertOrder(name, makeDoc, { count, earliest = null } = {}) {
  const actual = fullStatus(makeDoc());
  assert.equal(actual.pending, count > 0, `${name}: pending`);
  assert.equal(actual.count, count, `${name}: count`);
  assert.equal(actual.earliestExpiresAt, earliest, `${name}: earliest`);
  if (oracle.available) {
    const expected = oracle.summarizePendingChoices(makeDoc(), NOW, "agent-1");
    assert.deepEqual(
      { pending: actual.pending, count: actual.count, earliestExpiresAt: actual.earliestExpiresAt },
      { pending: expected.count > 0, count: expected.count, earliestExpiresAt: expected.earliestExpiresAt },
      `${name}: real session-workbench v${oracle.version} + zod ${oracle.zodVersion} differential`,
    );
  }
  return actual;
}
/** Define an own enumerable configurable getter, optionally replacing the data property. */
function accessor(target, key, get) {
  Object.defineProperty(target, key, { enumerable: true, configurable: true, get });
  return target;
}
/** Target card `c` plus an ordinary pending sibling `b` with a later expiry. */
function docWithPendingSibling() {
  return baseDoc({
    cards: {
      b: baseCard({ cardId: "b", expiresAt: NOW + 120_000 }),
      c: baseCard({ cardId: "c" }),
    },
  });
}

// ---------------------------------------------------------------------------
// Required fields: raw get -> full nested parse -> `key in parent`; deletion
// performed by a nested getter during parsing must reject the WHOLE document.
// ---------------------------------------------------------------------------
test("R140 r4 presence order: required nested fields check key in parent only after full nested parse (doc.cards/groups/items/actions/submission/selectedIds)", () => {
  // 1. doc.cards: cards-record value getter deletes doc.cards while returning a valid card.
  assertOrder("doc.cards: card value getter deletes doc.cards during cards parse -> invalid", () => {
    const doc = baseDoc({ cards: {} });
    const card = baseCard();
    accessor(doc.cards, "c", () => {
      delete doc.cards;
      return card;
    });
    return doc;
  }, { count: 0 });
  // Nested card field getter (deeper than cards record) also deletes doc.cards before doc presence check.
  assertOrder("doc.cards: nested card.title getter deletes doc.cards during full card parse -> invalid", () => {
    const doc = baseDoc();
    accessor(doc.cards.c, "title", () => {
      delete doc.cards;
      return "确认发布";
    });
    return doc;
  }, { count: 0 });
  // Even when the returned card is itself invalid, both errors reject; explicit + oracle differential.
  assertOrder("doc.cards: card value getter deletes doc.cards and returns invalid card -> invalid", () => {
    const doc = baseDoc({ cards: {} });
    const card = baseCard({ title: 123 });
    accessor(doc.cards, "c", () => {
      delete doc.cards;
      return card;
    });
    return doc;
  }, { count: 0 });

  // 2. card.groups: valid group element parsed, its getter deletes card.groups while being read.
  assertOrder("card.groups: groups[0] index getter deletes card.groups during element parse -> invalid", () => {
    const doc = baseDoc();
    const groups = [{ id: "g1", label: "分组" }];
    accessor(groups, "0", () => {
      delete doc.cards.c.groups;
      return { id: "g1", label: "分组" };
    });
    doc.cards.c.groups = groups;
    return doc;
  }, { count: 0 });
  assertOrder("card.groups: group.label getter deletes card.groups inside nested field parse -> invalid", () => {
    const doc = baseDoc();
    const group = { id: "g1", label: "分组" };
    accessor(group, "label", () => {
      delete doc.cards.c.groups;
      return "分组";
    });
    doc.cards.c.groups = [group];
    return doc;
  }, { count: 0 });

  // 3. card.items: valid item element getter deletes card.items while being read.
  assertOrder("card.items: items[0] index getter deletes card.items during element parse -> invalid", () => {
    const doc = baseDoc();
    const items = [{ id: "yes", label: "继续" }];
    accessor(items, "0", () => {
      delete doc.cards.c.items;
      return { id: "yes", label: "继续" };
    });
    doc.cards.c.items = items;
    return doc;
  }, { count: 0 });
  assertOrder("card.items: item.label getter deletes card.items inside nested field parse -> invalid", () => {
    const doc = baseDoc();
    const item = { id: "yes", label: "继续" };
    accessor(item, "label", () => {
      delete doc.cards.c.items;
      return "继续";
    });
    doc.cards.c.items = [item];
    return doc;
  }, { count: 0 });

  // 4. card.actions: valid action element getter deletes card.actions while being read.
  assertOrder("card.actions: actions[0] index getter deletes card.actions during element parse -> invalid", () => {
    const doc = baseDoc();
    const actions = [{ id: "submit", label: "提交" }];
    accessor(actions, "0", () => {
      delete doc.cards.c.actions;
      return { id: "submit", label: "提交" };
    });
    doc.cards.c.actions = actions;
    return doc;
  }, { count: 0 });
  assertOrder("card.actions: action.label getter deletes card.actions inside nested field parse -> invalid", () => {
    const doc = baseDoc();
    const action = { id: "submit", label: "提交" };
    accessor(action, "label", () => {
      delete doc.cards.c.actions;
      return "提交";
    });
    doc.cards.c.actions = [action];
    return doc;
  }, { count: 0 });

  // 5. card.submission: inner action getter deletes card.submission; sibling b is normally pending.
  assertOrder("card.submission: submission.action getter deletes card.submission during nested parse (sibling b pending) -> invalid whole doc", () => {
    const doc = docWithPendingSibling();
    const submission = {
      action: "submit",
      selectedIds: ["yes"],
      messageId: "m1",
      submittedAt: NOW,
      sendFailed: false,
    };
    accessor(submission, "action", () => {
      delete doc.cards.c.submission;
      return "submit";
    });
    doc.cards.c.submission = submission;
    return doc;
  }, { count: 0 });
  // Inner action remains valid even when another inner getter deletes the parent after action was read.
  assertOrder("card.submission: later submission.messageId getter deletes card.submission after action parsed (sibling b pending) -> invalid whole doc", () => {
    const doc = docWithPendingSibling();
    const submission = {
      action: "submit",
      selectedIds: ["yes"],
      messageId: "m1",
      submittedAt: NOW,
      sendFailed: false,
    };
    accessor(submission, "messageId", () => {
      delete doc.cards.c.submission;
      return "m1";
    });
    doc.cards.c.submission = submission;
    return doc;
  }, { count: 0 });

  // 6. submission.selectedIds: element getter deletes submission.selectedIds during array validation.
  assertOrder("submission.selectedIds: selectedIds[0] getter deletes submission.selectedIds during nested array parse (sibling b pending) -> invalid whole doc", () => {
    const doc = docWithPendingSibling();
    const selectedIds = ["yes"];
    accessor(selectedIds, "0", () => {
      delete doc.cards.c.submission.selectedIds;
      return "yes";
    });
    doc.cards.c.submission = {
      action: "submit",
      selectedIds,
      messageId: "m1",
      submittedAt: NOW,
      sendFailed: false,
    };
    return doc;
  }, { count: 0 });
  // Per-field JIT order: selectedIds' own presence is checked right after its nested array parse,
  // BEFORE the later messageId getter runs. That later getter deletes selectedIds only after it was
  // already accepted; submission remains valid/submitted, so only the ordinary sibling b is pending.
  assertOrder("submission.selectedIds: later messageId getter deletes selectedIds after its own presence check -> selectedIds snapshot accepted, sibling b pending only", () => {
    const doc = docWithPendingSibling();
    const submission = {
      action: "submit",
      selectedIds: ["yes"],
      messageId: "m1",
      submittedAt: NOW,
      sendFailed: false,
    };
    accessor(submission, "messageId", () => {
      delete submission.selectedIds;
      return "m1";
    });
    doc.cards.c.submission = submission;
    return doc;
  }, { count: 1, earliest: NOW + 120_000 });

  // Required primitive: validate raw first, then presence. Both invalid and valid self-deleting values reject.
  assertOrder("required primitive card.title: invalid raw 123 + deletes itself -> invalid (validation before/after presence both reject)", () => {
    const doc = baseDoc();
    accessor(doc.cards.c, "title", () => {
      delete doc.cards.c.title;
      return 123;
    });
    return doc;
  }, { count: 0 });
  assertOrder("required primitive card.title: valid raw then deletes itself -> invalid (presence checked after validation)", () => {
    const doc = baseDoc();
    accessor(doc.cards.c, "title", () => {
      delete doc.cards.c.title;
      return "确认发布";
    });
    return doc;
  }, { count: 0 });
});

// ---------------------------------------------------------------------------
// Optional fields: raw get -> (raw !== undefined ? full nested parse) ->
// `key in parent`; if absent at final presence drop parsed value/default.
// Zod JIT optional-in/out also ignores inner issues when finally absent.
// ---------------------------------------------------------------------------
test("R140 r4 presence order: optional nested field fully parses then absent parent drops the parsed value (valid resolved.reason deletes card.resolved -> still pending)", () => {
  // 7. The headline counterexample: resolved looks resolved during parse, but its reason getter
  // deletes card.resolved; after nested parse completes `!("resolved" in card)` -> dropped/default
  // -> card remains open/pending, count=1.
  assertOrder("card.resolved: reason getter deletes card.resolved after returning valid reason -> parsed value dropped, still pending", () => {
    const doc = baseDoc();
    const resolved = { at: NOW - 1, reason: "withdrawn" };
    accessor(resolved, "reason", () => {
      delete doc.cards.c.resolved;
      return "withdrawn";
    });
    doc.cards.c.resolved = resolved;
    return doc;
  }, { count: 1, earliest: NOW + 60_000 });
  // Deletion during the first inner field (at), rest of the resolved object still valid.
  assertOrder("card.resolved: at getter deletes card.resolved, later valid reason still parsed -> dropped, pending", () => {
    const doc = baseDoc();
    const resolved = { at: NOW - 1, reason: "withdrawn" };
    accessor(resolved, "at", () => {
      delete doc.cards.c.resolved;
      return NOW - 1;
    });
    doc.cards.c.resolved = resolved;
    return doc;
  }, { count: 1, earliest: NOW + 60_000 });
  // Deletion during optional inner note read (note omitted/absent) after at/reason valid.
  assertOrder("card.resolved: optional note getter deletes card.resolved -> resolved value dropped, pending", () => {
    const doc = baseDoc();
    const resolved = { at: NOW - 1, reason: "withdrawn" };
    accessor(resolved, "note", () => {
      delete doc.cards.c.resolved;
      return 123;
    });
    doc.cards.c.resolved = resolved;
    return doc;
  }, { count: 1, earliest: NOW + 60_000 });
  // Control: same valid resolved object with no deletion -> not pending, count=0.
  assertOrder("card.resolved control: valid resolved present throughout -> resolved, count=0", () => {
    const doc = baseDoc();
    doc.cards.c.resolved = { at: NOW - 1, reason: "withdrawn" };
    return doc;
  }, { count: 0 });
  // Control: valid resolved with inner note getter returning invalid 123 but parent stays present -> inner optional note
  // is treated absent only if note key absent; here note property exists getter and returns 123 while present => invalid.
  assertOrder("card.resolved control: nested note getter returns invalid 123 while resolved stays present -> inner optional present invalid -> whole invalid", () => {
    const doc = baseDoc();
    const resolved = { at: NOW - 1, reason: "withdrawn" };
    accessor(resolved, "note", () => 123);
    doc.cards.c.resolved = resolved;
    return doc;
  }, { count: 0 });
});

test("R140 r4 presence order: optional raw undefined/valid/invalid and nested-invalid cases match real Zod final-presence semantics", () => {
  // raw === undefined, key in obj TRUE (ordinary getter stays): optional accepts undefined -> default/pending.
  assertOrder("optional hint: getter returns undefined and property remains present -> optional undefined valid, pending", () => {
    const doc = baseDoc();
    accessor(doc.cards.c, "hint", () => undefined);
    return doc;
  }, { count: 1, earliest: NOW + 60_000 });
  // raw === undefined, key in obj FALSE (getter deleted itself): optional missing -> default/pending.
  assertOrder("optional hint: getter returns undefined and deletes card.hint -> absent default valid, pending", () => {
    const doc = baseDoc();
    accessor(doc.cards.c, "hint", () => {
      delete doc.cards.c.hint;
      return undefined;
    });
    return doc;
  }, { count: 1, earliest: NOW + 60_000 });
  // raw valid but final presence false -> parsed value dropped, optional default valid.
  assertOrder("optional hint: valid raw string then deletes parent during get -> absent default valid, pending", () => {
    const doc = baseDoc();
    accessor(doc.cards.c, "hint", () => {
      delete doc.cards.c.hint;
      return "提示";
    });
    return doc;
  }, { count: 1, earliest: NOW + 60_000 });
  // raw invalid while final presence stays true -> optional present invalid rejects (O4).
  assertOrder("optional hint: invalid raw 123 stays present -> inner invalid_type rejects, count=0", () => {
    const doc = baseDoc();
    accessor(doc.cards.c, "hint", () => 123);
    return doc;
  }, { count: 0 });
  // raw invalid primitive but getter deleted parent during get: real JIT optional branch sees issues>0 and present=false,
  // ignores issues and drops value (measured real oracle O3) -> valid pending.
  assertOrder("optional hint: invalid raw 123 deleted during get -> JIT ignores absent-key issues, default valid pending", () => {
    const doc = baseDoc();
    accessor(doc.cards.c, "hint", () => {
      delete doc.cards.c.hint;
      return 123;
    });
    return doc;
  }, { count: 1, earliest: NOW + 60_000 });
  // raw non-null invalid primitive deleted during get -> optional absent valid (real oracle O7).
  assertOrder("optional resolved: invalid raw 123 deleted during get -> absent default valid, pending", () => {
    const doc = baseDoc();
    accessor(doc.cards.c, "resolved", () => {
      delete doc.cards.c.resolved;
      return 123;
    });
    return doc;
  }, { count: 1, earliest: NOW + 60_000 });
  // raw null is valid for nullable inner; whether present or absent it is unresolved/null -> pending.
  assertOrder("optional resolved: raw null deleted during get -> absent/null valid, pending", () => {
    const doc = baseDoc();
    accessor(doc.cards.c, "resolved", () => {
      delete doc.cards.c.resolved;
      return null;
    });
    return doc;
  }, { count: 1, earliest: NOW + 60_000 });
  // raw array is invalid for resolved object, but absent at final presence -> optional ignores absent-key issues (O9).
  assertOrder("optional resolved: invalid raw array deleted during get -> absent ignores issues valid, pending", () => {
    const doc = baseDoc();
    accessor(doc.cards.c, "resolved", () => {
      delete doc.cards.c.resolved;
      return [];
    });
    return doc;
  }, { count: 1, earliest: NOW + 60_000 });
  assertOrder("optional resolved: invalid raw array stays present -> rejects, count=0", () => {
    const doc = baseDoc();
    accessor(doc.cards.c, "resolved", () => []);
    return doc;
  }, { count: 0 });
  // Nested parse invalid (bad reason) + parent deleted by that same nested getter -> absent at final presence,
  // real JIT ignores inner issues and drops value (O5) -> pending.
  assertOrder("optional resolved: nested invalid reason deletes card.resolved -> absent at final presence ignores inner invalid, pending", () => {
    const doc = baseDoc();
    const resolved = { at: NOW - 1, reason: "withdrawn" };
    accessor(resolved, "reason", () => {
      delete doc.cards.c.resolved;
      return "bad-reason";
    });
    doc.cards.c.resolved = resolved;
    return doc;
  }, { count: 1, earliest: NOW + 60_000 });
  // Nested invalid at (-1) deletes parent -> same absent path (O6).
  assertOrder("optional resolved: nested invalid at -1 deletes card.resolved -> absent at final presence ignores inner invalid, pending", () => {
    const doc = baseDoc();
    const resolved = { at: NOW - 1, reason: "withdrawn" };
    accessor(resolved, "at", () => {
      delete doc.cards.c.resolved;
      return -1;
    });
    doc.cards.c.resolved = resolved;
    return doc;
  }, { count: 1, earliest: NOW + 60_000 });
  // Nested invalid while parent stays present -> definitely rejects.
  assertOrder("optional resolved control: nested invalid reason stays present -> rejects, count=0", () => {
    const doc = baseDoc();
    const resolved = { at: NOW - 1, reason: "withdrawn" };
    accessor(resolved, "reason", () => "bad-reason");
    doc.cards.c.resolved = resolved;
    return doc;
  }, { count: 0 });
  // Nested invalid forged optional note while parent resolved is deleted during nested parse (O12):
  // inner note absent ignores 123, resolved object parse succeeds, outer optional absent drops value -> pending.
  assertOrder("optional resolved: reason getter deletes card.resolved, nested optional note getter returns invalid 123 -> pending", () => {
    const doc = baseDoc();
    const resolved = { at: NOW - 1, reason: "withdrawn" };
    accessor(resolved, "reason", () => {
      delete doc.cards.c.resolved;
      return "withdrawn";
    });
    accessor(resolved, "note", () => 123);
    doc.cards.c.resolved = resolved;
    return doc;
  }, { count: 1, earliest: NOW + 60_000 });
  // Deferred deletion: earlier inner field is invalid WITHOUT deleting parent, a later inner getter
  // still runs in Zod JIT (no abortEarly) and deletes card.resolved; final outer presence absent
  // ignores all inner issues and drops the value -> pending (measured real oracle O13/O14/O15).
  assertOrder("optional resolved: reason invalid (present, no delete) then later note getter deletes card.resolved -> final absent ignores issues, pending", () => {
    const doc = baseDoc();
    const resolved = { at: NOW - 1, reason: "withdrawn" };
    accessor(resolved, "reason", () => "bad-reason");
    accessor(resolved, "note", () => {
      delete doc.cards.c.resolved;
      return "later-note";
    });
    doc.cards.c.resolved = resolved;
    return doc;
  }, { count: 1, earliest: NOW + 60_000 });
  assertOrder("optional resolved: at invalid (present, no delete) then later reason getter deletes card.resolved returning valid -> final absent ignores issues, pending", () => {
    const doc = baseDoc();
    const resolved = { at: NOW - 1, reason: "withdrawn" };
    accessor(resolved, "at", () => -1);
    accessor(resolved, "reason", () => {
      delete doc.cards.c.resolved;
      return "withdrawn";
    });
    doc.cards.c.resolved = resolved;
    return doc;
  }, { count: 1, earliest: NOW + 60_000 });
  assertOrder("optional resolved: reason invalid (present, no delete) then note getter deletes card.resolved returning undefined -> pending", () => {
    const doc = baseDoc();
    const resolved = { at: NOW - 1, reason: "withdrawn" };
    accessor(resolved, "reason", () => "bad-reason");
    accessor(resolved, "note", () => {
      delete doc.cards.c.resolved;
      return undefined;
    });
    doc.cards.c.resolved = resolved;
    return doc;
  }, { count: 1, earliest: NOW + 60_000 });
  // Control: one earlier invalid with no later deletion leaves parent present -> invalid whole.
  assertOrder("optional resolved control: at invalid present and no later deletion even if note valid -> invalid count=0", () => {
    const doc = baseDoc();
    const resolved = { at: NOW - 1, reason: "withdrawn" };
    accessor(resolved, "at", () => -1);
    doc.cards.c.resolved = resolved;
    return doc;
  }, { count: 0 });
});

test("R140 r4 presence order: raw get and final presence happen once each in declaration order for nested stateful fixtures", () => {
  // Headline counterexample instrumented: parent resolved getter once, then nested at getter once,
  // then nested reason getter once (which deletes the parent key); final `key in parent` is a has
  // check and must not invoke any getter again. Result is absent/dropped -> still pending count=1.
  let resolvedGets = 0;
  let atGets = 0;
  let reasonGets = 0;
  const doc = baseDoc();
  const resolved = { at: NOW - 1, reason: "withdrawn" };
  accessor(resolved, "at", () => {
    atGets += 1;
    return NOW - 1;
  });
  accessor(resolved, "reason", () => {
    reasonGets += 1;
    delete doc.cards.c.resolved;
    return "withdrawn";
  });
  accessor(doc.cards.c, "resolved", () => {
    resolvedGets += 1;
    return resolved;
  });
  const actual = fullStatus(doc);
  assert.equal(actual.pending, true, "dropped optional resolved keeps card pending");
  assert.equal(actual.count, 1);
  assert.equal(actual.earliestExpiresAt, NOW + 60_000);
  assert.equal(resolvedGets, 1, "card.resolved raw get once");
  assert.equal(atGets, 1, "resolved.at once");
  assert.equal(reasonGets, 1, "resolved.reason once; final presence uses `in`, never calls getters again");
});
