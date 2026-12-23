/**
 * R73 (dispatch 186) — pure copy/glyph presentation for the compact micro-fold
 * idle row under an expanded workspace.
 *
 * Collapsed: muted ChevronRight + "N 个空闲", accessible "展开 N 个空闲会话".
 * Expanded:  muted ChevronDown  + "收起空闲", accessible "收起 N 个空闲会话".
 * The retired "查看全部 (N 个空闲)" wording never appears in the UI. Geometry
 * (the shared status-glyph column and text column) lives in host-tree-view.tsx.
 */
export type IdleToggleGlyphName = "ChevronRight" | "ChevronDown";

export interface IdleTogglePresentation {
  /** Visible, compact copy only. */
  readonly visibleLabel: string;
  /** Complete accessible name with the action, exact count and noun. */
  readonly accessibilityLabel: string;
  readonly accessibilityState: { readonly expanded: boolean };
  readonly glyph: IdleToggleGlyphName;
}

export function idleTogglePresentation(
  idleCount: number,
  expanded: boolean,
): IdleTogglePresentation | null {
  if (typeof idleCount !== "number" || !Number.isFinite(idleCount) || idleCount <= 0) return null;
  const count = Math.trunc(idleCount);
  if (count <= 0) return null;
  return expanded
    ? {
        visibleLabel: "收起空闲",
        accessibilityLabel: `收起 ${count} 个空闲会话`,
        accessibilityState: { expanded: true },
        glyph: "ChevronDown",
      }
    : {
        visibleLabel: `${count} 个空闲`,
        accessibilityLabel: `展开 ${count} 个空闲会话`,
        accessibilityState: { expanded: false },
        glyph: "ChevronRight",
      };
}
