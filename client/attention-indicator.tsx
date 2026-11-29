import { Icon } from "@getpaseo/plugin/client/react-native";
import { View } from "react-native";

export function attentionLabel(status: "needs_input" | "attention", chinese: boolean) {
  return status === "needs_input"
    ? chinese
      ? "待回答"
      : "Needs your answer"
    : chinese
      ? "待查看"
      : "Needs review";
}

export function AttentionIndicator({
  status,
  id,
  color,
  chinese,
}: {
  status: "needs_input" | "attention";
  id: string;
  color: string;
  chinese: boolean;
}) {
  return (
    <View
      testID={id}
      accessibilityRole="image"
      accessibilityLabel={attentionLabel(status, chinese)}
      style={{ width: 16, height: 16, alignItems: "center", justifyContent: "center" }}
    >
      <Icon
        name={status === "needs_input" ? "MessageCircleQuestion" : "BellDot"}
        size={15}
        color={color}
      />
    </View>
  );
}
