export interface AnchorRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PopoverPositionInput {
  anchor: AnchorRect;
  menuWidth: number;
  menuHeight: number;
  windowWidth: number;
  windowHeight: number;
  margin?: number;
  gap?: number;
}

export interface PopoverPositionResult {
  left: number;
  top: number;
  placement: "below" | "above";
}

/** Distance between the trigger rectangle and the anchored surface. */
export const ANCHOR_POPOVER_GAP = 4;

function clamp(value: number, min: number, max: number): number {
  if (max <= min) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * Computes screen coordinates for a compact menu anchored to a trigger rectangle.
 * Aligns the menu's right edge with the trigger by default, keeps it inside the
 * viewport margin, and flips above the trigger when bottom space is insufficient.
 */
export function computePopoverPosition({
  anchor,
  menuWidth,
  menuHeight,
  windowWidth,
  windowHeight,
  margin = 8,
  gap = ANCHOR_POPOVER_GAP,
}: PopoverPositionInput): PopoverPositionResult {
  const maxLeft = Math.max(margin, windowWidth - menuWidth - margin);
  const preferredLeft = anchor.x + anchor.width - menuWidth;
  const left = Math.round(clamp(preferredLeft, margin, maxLeft));

  // AnchorMenu bounds the rendered menu to the viewport (maxHeight). Clamp the
  // positioning height the same way so a stale or oversized estimate can never
  // degenerate the clamp (maxTop < margin) and push the menu top off-screen or
  // its bottom out of the window (L2, dispatch 82-A).
  const boundedMenuHeight = Math.max(0, Math.min(menuHeight, windowHeight - 2 * margin));

  const belowTop = anchor.y + anchor.height + gap;
  const spaceBelow = windowHeight - margin - (anchor.y + anchor.height);
  const spaceAbove = anchor.y - margin;
  const maxTop = Math.max(margin, windowHeight - boundedMenuHeight - margin);

  if (belowTop + boundedMenuHeight <= windowHeight - margin) {
    return { left, top: Math.round(clamp(belowTop, margin, maxTop)), placement: "below" };
  }

  if (spaceAbove > spaceBelow) {
    const aboveTop = anchor.y - gap - boundedMenuHeight;
    return { left, top: Math.round(clamp(aboveTop, margin, maxTop)), placement: "above" };
  }

  return { left, top: Math.round(clamp(belowTop, margin, maxTop)), placement: "below" };
}
