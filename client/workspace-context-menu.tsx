import { Icon, Modal as HostModal } from "@getpaseo/plugin/client/react-native";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useEffect } from "react";
import { Modal, Pressable, Text, View, useWindowDimensions } from "react-native";
import { mountContextMenuKeyboard, type MenuPoint } from "./web";

export function WorkspaceContextMenu({
  point,
  theme,
  actions,
  error,
  close,
  title,
  embedded = false,
}: {
  embedded?: boolean;
  point?: MenuPoint;
  title?: string;
  theme: PluginScreenProps["theme"];
  actions: {
    label: string;
    icon: string;
    onPress(): void;
    disabled?: boolean;
    destructive?: boolean;
  }[];
  error: string | null;
  close(): void;
}) {
  const { width, height } = useWindowDimensions();
  const c = theme.colors;
  const menuWidth = Math.min(260, width - 16);
  const menuHeight = actions.length * 38 + 16 + (error ? 70 : 0);
  useEffect(() => (point ? mountContextMenuKeyboard(close) : undefined), [close, !!point]);
  const content = (
    <View
      accessibilityRole="menu"
      testID="workspace-context-menu"
      style={{
        ...(point
          ? {
              position: "absolute" as const,
              left: Math.max(8, Math.min(point.x, width - menuWidth - 8)),
              top: Math.max(8, Math.min(point.y, height - menuHeight - 8)),
              width: menuWidth,
            }
          : {}),
        padding: 6,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surface1,
      }}
    >
      {actions.map((action) => (
        <Pressable
          key={action.label}
          accessibilityRole="menuitem"
          accessibilityLabel={action.label}
          disabled={action.disabled}
          onPress={action.onPress}
          style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => ({
            minHeight: point ? 38 : 48,
            paddingHorizontal: 10,
            borderRadius: 5,
            flexDirection: "row",
            gap: 10,
            alignItems: "center",
            opacity: action.disabled ? 0.4 : 1,
            backgroundColor: hovered || pressed ? c.surface2 : "transparent",
          })}
        >
          <Icon
            name={action.icon}
            size={15}
            color={action.destructive ? c.statusDanger : c.foregroundMuted}
          />
          <Text style={{ fontSize: 13, color: action.destructive ? c.statusDanger : c.foreground }}>
            {action.label}
          </Text>
        </Pressable>
      ))}
      {error && (
        <Text accessibilityRole="alert" style={{ color: c.statusDanger, padding: 8, fontSize: 12 }}>
          {error}
        </Text>
      )}
    </View>
  );
  if (embedded) return content;
  if (!point)
    return (
      <HostModal
        title={title ?? "Workspace 操作"}
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <HostModal.Content contentContainerStyle={{ padding: 6 }}>{content}</HostModal.Content>
      </HostModal>
    );
  return (
    <Modal transparent visible animationType="none" onRequestClose={close}>
      <Pressable
        testID="workspace-context-backdrop"
        accessibilityLabel="关闭菜单"
        onPress={close}
        style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
      />
      {content}
    </Modal>
  );
}
