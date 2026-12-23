import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useState } from "react";
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { type AnchorRect, computePopoverPosition } from "./anchor-position.ts";
import { useScaleSize } from "./text-scale.ts";

export { ANCHOR_POPOVER_GAP, type AnchorRect, computePopoverPosition } from "./anchor-position.ts";

/** Viewport margin kept in sync with computePopoverPosition's default. */
const VIEWPORT_MARGIN = 8;

export function AnchorMenu({
  anchor,
  width,
  estimatedHeight = 180,
  busy = false,
  theme,
  onClose,
  children,
  footer,
  onMeasuredHeight,
}: {
  anchor: AnchorRect;
  width: number;
  estimatedHeight?: number;
  busy?: boolean;
  theme: PluginSidebarViewProps["theme"];
  onClose: () => void;
  children: ReactNode;
  /**
   * Fixed bottom action row (confirm/cancel). Rendered OUTSIDE the scrollable
   * content with flexShrink:0 so it is never pushed out of the window, no
   * matter how many host warnings or how large the text size (L2, dispatch
   * 82-A). The scrollable children above carry the variable-length content.
   */
  footer?: ReactNode;
  /**
   * Reports the measured, already viewport-bounded panel height so an owning
   * inline row can reserve the same real layout space below itself. Never a
   * hard-coded menu height: 0/null until ResizeObserver reports.
   */
  onMeasuredHeight?: (height: number | null) => void;
}) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  // G3-RWS-01: keep the menu hidden ONLY until the very first ResizeObserver
  // measurement arrives. Never reset measuredHeight to null on anchor/width
  // changes via a passive effect — real react-native-web uses a singleton
  // ResizeObserver that does not re-fire for same-size moves and may race
  // passive effects on mode switches, locking opacity at 0 permanently.
  const [measuredHeight, setMeasuredHeight] = useState<number | null>(null);

  const effectiveWidth = Math.min(width, Math.max(160, windowWidth - 16));
  // Bounded menu height: long warning lists / big text sizes / short windows
  // must never grow the menu past the viewport. The content area scrolls and
  // the footer row stays fixed, so the confirm action is always reachable.
  const maxMenuHeight = Math.max(120, windowHeight - 2 * VIEWPORT_MARGIN);
  const position = computePopoverPosition({
    anchor,
    menuWidth: effectiveWidth,
    menuHeight: measuredHeight ?? estimatedHeight,
    windowWidth,
    windowHeight,
  });

  return (
    <Modal
      visible
      transparent
      animationType="none"
      onRequestClose={() => {
        if (!busy) onClose();
      }}
    >
      <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="关闭菜单"
          onPress={() => {
            if (!busy) onClose();
          }}
          style={StyleSheet.absoluteFill}
        />
        <View
          onLayout={(event) => {
            const nextHeight = Math.ceil(event.nativeEvent.layout.height);
            if (nextHeight > 0) {
              setMeasuredHeight((prev) => (prev === nextHeight ? prev : nextHeight));
              onMeasuredHeight?.(nextHeight);
            }
          }}
          style={{
            position: "absolute",
            left: position.left,
            top: position.top,
            width: effectiveWidth,
            maxHeight: maxMenuHeight,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surface0,
            padding: 4,
            opacity: measuredHeight === null ? 0 : 1,
            shadowColor: "#000000",
            shadowOpacity: 0.24,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 6 },
            elevation: 8,
          }}
        >
          <ScrollView
            style={{ flexGrow: 0, flexShrink: 1 }}
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>
          {footer != null && <View style={{ flexShrink: 0 }}>{footer}</View>}
        </View>
      </View>
    </Modal>
  );
}

export function AnchorMenuItem({
  icon,
  label,
  color,
  theme,
  disabled = false,
  onPress,
}: {
  icon: string;
  label: string;
  color: string;
  theme: PluginSidebarViewProps["theme"];
  disabled?: boolean;
  onPress: () => void;
}) {
  const fs = useScaleSize();
  return (
    <Pressable
      accessibilityRole="menuitem"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={(state) => {
        const hovered = "hovered" in state && Boolean((state as { hovered?: boolean }).hovered);
        return {
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          minHeight: 32,
          paddingHorizontal: 8,
          paddingVertical: 5,
          borderRadius: 6,
          backgroundColor: (state.pressed || hovered) && !disabled ? theme.colors.surface2 : "transparent",
          opacity: disabled ? 0.45 : 1,
        };
      }}
    >
      <Icon name={icon} size={fs(13)} color={color} />
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          fontSize: fs(12),
          lineHeight: fs(16),
          color,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function AnchorMenuDivider({ theme }: { theme: PluginSidebarViewProps["theme"] }) {
  return (
    <View
      style={{
        height: 1,
        backgroundColor: theme.colors.border,
        marginVertical: 3,
        marginHorizontal: 4,
      }}
    />
  );
}

export function AnchorCompactButton({
  label,
  borderColor,
  backgroundColor,
  textColor,
  theme,
  disabled = false,
  onPress,
}: {
  label: string;
  borderColor: string;
  backgroundColor: string;
  textColor: string;
  theme: PluginSidebarViewProps["theme"];
  disabled?: boolean;
  onPress: () => void;
}) {
  // Paseo 0.22.3 renderer module 1551 (Button) + module 783
  // (createControlGeometry): default md uses control minHeight 32 on a fine
  // pointer (44 for coarse/touch), horizontal padding spacing[4]=16
  // (spacing[6]=24 for touch), a 1px border, centred row content, base label
  // 14px/500. Heights are minimums, never fixed: labels may wrap and grow.
  const media = (globalThis as { matchMedia?: (query: string) => { matches: boolean } }).matchMedia;
  const coarsePointer = Platform.OS !== "web" || Boolean(media?.call(globalThis, "(pointer: coarse)").matches);
  const minHeight = coarsePointer ? 44 : 32;
  const paddingHorizontal = coarsePointer ? 24 : 16;
  const fs = useScaleSize();
  // Host Button md base label is 14 at default appearance; larger plugin text
  // preferences may enlarge it, never shrink below the host's readable base.
  const fontSize = Math.max(theme.fontSize?.base ?? 14, fs(13));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        minHeight,
        paddingHorizontal,
        borderRadius: 6,
        borderWidth: 1,
        borderStyle: "solid",
        borderColor,
        backgroundColor,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text style={{ flexShrink: 1, fontSize, fontWeight: "500", textAlign: "center", color: textColor }}>
        {label}
      </Text>
    </Pressable>
  );
}
