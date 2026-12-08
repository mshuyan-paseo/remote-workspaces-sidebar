import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { type AnchorRect, computePopoverPosition } from "./anchor-position.ts";
import { useScaleSize } from "./text-scale.ts";

export { type AnchorRect, computePopoverPosition } from "./anchor-position.ts";

export function AnchorMenu({
  anchor,
  width,
  estimatedHeight = 180,
  busy = false,
  theme,
  onClose,
  children,
}: {
  anchor: AnchorRect;
  width: number;
  estimatedHeight?: number;
  busy?: boolean;
  theme: PluginSidebarViewProps["theme"];
  onClose: () => void;
  children: ReactNode;
}) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const [measuredHeight, setMeasuredHeight] = useState<number | null>(null);

  useEffect(() => {
    setMeasuredHeight(null);
  }, [anchor.x, anchor.y, width]);

  const effectiveWidth = Math.min(width, Math.max(160, windowWidth - 16));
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
            if (nextHeight > 0 && nextHeight !== measuredHeight) {
              setMeasuredHeight(nextHeight);
            }
          }}
          style={{
            position: "absolute",
            left: position.left,
            top: position.top,
            width: effectiveWidth,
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
          {children}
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
  disabled = false,
  onPress,
}: {
  label: string;
  borderColor: string;
  backgroundColor: string;
  textColor: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  const fs = useScaleSize();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={{
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 6,
        borderWidth: 1,
        borderColor,
        backgroundColor,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text style={{ fontSize: fs(12), lineHeight: fs(16), fontWeight: "600", color: textColor }}>
        {label}
      </Text>
    </Pressable>
  );
}
