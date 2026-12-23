/**
 * R73 / dispatch 186 — compact micro-fold idle toggle copy.
 * The visible wording is "N 个空闲" (collapsed) / "收起空闲" (expanded);
 * "查看全部 (...)" is retired. Accessibility keeps the full count and action.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as presentation from "../client/idle-toggle-presentation.ts";

test("R73 copy: collapsed shows only 'N 个空闲' with a muted right chevron and full accessible name", () => {
  const collapsed = presentation.idleTogglePresentation;
  assert.equal(typeof collapsed, "function", "idle-toggle-presentation exports the pure copy/glyph helper");
  for (const count of [1, 2, 3, 10, 99]) {
    assert.deepEqual(collapsed(count, false), {
      visibleLabel: `${count} 个空闲`,
      accessibilityLabel: `展开 ${count} 个空闲会话`,
      accessibilityState: { expanded: false },
      glyph: "ChevronRight",
    }, `${count} collapsed`);
  }
});

test("R73 copy: expanded shows '收起空闲' with a down chevron and full accessible name", () => {
  const view = presentation.idleTogglePresentation;
  assert.equal(typeof view, "function");
  for (const count of [1, 3, 12]) {
    assert.deepEqual(view(count, true), {
      visibleLabel: "收起空闲",
      accessibilityLabel: `收起 ${count} 个空闲会话`,
      accessibilityState: { expanded: true },
      glyph: "ChevronDown",
    }, `${count} expanded`);
  }
});

test("R73 copy: retired wording never appears and invalid counts offer no toggle", () => {
  const view = presentation.idleTogglePresentation;
  assert.equal(typeof view, "function");
  for (const count of [0, -1, -3, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(view(count, false), null, `collapsed invalid count ${count}`);
    assert.equal(view(count, true), null, `expanded invalid count ${count}`);
  }
  for (const count of [1, 3, 42]) {
    for (const expanded of [false, true]) {
      const copy = view(count, expanded);
      assert.ok(copy);
      assert.equal(/查看全部|全部空闲|另有|未列出/.test(`${copy.visibleLabel} ${copy.accessibilityLabel}`), false, `no legacy wording for ${count}/${expanded}`);
      assert.ok(copy.accessibilityLabel.includes(`${count} 个空闲会话`), "accessible name carries the exact idle count");
      assert.equal(copy.accessibilityLabel.startsWith(expanded ? "收起 " : "展开 "), true, "accessible name carries the action");
      assert.deepEqual(copy.accessibilityState, { expanded });
    }
  }
});
