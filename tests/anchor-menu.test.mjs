import assert from "node:assert/strict";
import test from "node:test";
import { computePopoverPosition } from "../client/anchor-position.ts";

test("computePopoverPosition places compact menu below and right-aligned to trigger", () => {
  const pos = computePopoverPosition({
    anchor: { x: 240, y: 120, width: 22, height: 22 },
    menuWidth: 184,
    menuHeight: 150,
    windowWidth: 1200,
    windowHeight: 800,
  });

  assert.deepEqual(pos, {
    left: 240 + 22 - 184,
    top: 120 + 22 + 4,
    placement: "below",
  });
});

test("computePopoverPosition flips above trigger when bottom space is insufficient", () => {
  const pos = computePopoverPosition({
    anchor: { x: 250, y: 710, width: 22, height: 22 },
    menuWidth: 184,
    menuHeight: 150,
    windowWidth: 1200,
    windowHeight: 760,
  });

  assert.deepEqual(pos, {
    left: 250 + 22 - 184,
    top: 710 - 4 - 150,
    placement: "above",
  });
});

test("computePopoverPosition clamps horizontally and handles narrow viewports", () => {
  const leftEdge = computePopoverPosition({
    anchor: { x: 4, y: 80, width: 20, height: 20 },
    menuWidth: 184,
    menuHeight: 140,
    windowWidth: 360,
    windowHeight: 640,
  });
  assert.equal(leftEdge.left, 8);
  assert.equal(leftEdge.placement, "below");

  const rightEdge = computePopoverPosition({
    anchor: { x: 350, y: 80, width: 20, height: 20 },
    menuWidth: 184,
    menuHeight: 140,
    windowWidth: 360,
    windowHeight: 640,
  });
  assert.equal(rightEdge.left, 360 - 184 - 8);
});
