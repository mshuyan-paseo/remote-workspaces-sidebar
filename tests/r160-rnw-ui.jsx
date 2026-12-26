/**
 * R160 r2/r3 test-only renderer for the plugin settings surface. Production
 * keeps importing @getpaseo/plugin/client/ui; the browser harness aliases that
 * module here so HostTreeSettingsScreen renders the repo-self-contained local
 * React DOM primitives for screenshots and real clicks. No third-party RN
 * runtime is imported (r3 Y1: react-native-web is not a declared dependency).
 * Data/icon helpers are reused from the existing browser host double.
 */
import React from "react";
import * as RNW from "./r160-rnw-native.jsx";

export { Icon, ProjectIcon, TextInput, copyText, useToast } from "./browser/host.jsx";

const LIGHT = {
  surface0: "#ffffff",
  surface1: "#ebebed",
  surface2: "#f4f4f5",
  border: "#e4e4e7",
  foreground: "#18181b",
  foregroundMuted: "#71717a",
};

export function Loading() {
  return React.createElement(RNW.ActivityIndicator, { size: "small", color: LIGHT.foregroundMuted, testID: "settings-loading" });
}

export function SettingsSection({ title, children }) {
  return React.createElement(
    RNW.View,
    { testID: "settings-section", style: { paddingHorizontal: 18, paddingTop: 20, paddingBottom: 28, backgroundColor: LIGHT.surface0 } },
    React.createElement(
      RNW.Text,
      { style: { fontSize: 18, lineHeight: 24, fontWeight: "700", color: LIGHT.foreground, marginBottom: 8 } },
      title,
    ),
    React.createElement(RNW.View, null, children),
  );
}

function RowLabel({ label, hint, error, disabled, block = false }) {
  return React.createElement(
    RNW.View,
    { style: block ? { minWidth: 0, flexShrink: 0 } : { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 } },
    React.createElement(
      RNW.Text,
      { style: { fontSize: 14, lineHeight: 20, fontWeight: "500", color: disabled ? LIGHT.foregroundMuted : LIGHT.foreground } },
      label,
    ),
    hint ? React.createElement(
      RNW.Text,
      { style: { marginTop: 2, fontSize: 12, lineHeight: 17, color: LIGHT.foregroundMuted } },
      hint,
    ) : null,
    error ? React.createElement(
      RNW.Text,
      { style: { marginTop: 4, fontSize: 12, lineHeight: 17, color: "#dc2626" } },
      error,
    ) : null,
  );
}

export function SettingsRow({ label, hint, error, disabled, children, testID }) {
  return React.createElement(
    RNW.View,
    { testID: testID ?? "settings-row", "aria-label": label, style: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: LIGHT.border, opacity: disabled ? 0.65 : 1 } },
    React.createElement(RowLabel, { label, hint, error, disabled, block: true }),
    children != null ? React.createElement(RNW.View, { style: { marginTop: 9, alignItems: "flex-start" } }, children) : null,
  );
}

export function SettingsSwitch({ label, hint, error, value, onValueChange, disabled }) {
  return React.createElement(
    RNW.View,
    { style: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: LIGHT.border, flexDirection: "row", alignItems: "center", gap: 12, opacity: disabled ? 0.65 : 1 } },
    React.createElement(RowLabel, { label, hint, error, disabled }),
    React.createElement(
      RNW.Pressable,
      {
        accessibilityRole: "switch",
        accessibilityLabel: label,
        accessibilityState: { checked: Boolean(value), disabled: Boolean(disabled) },
        "aria-checked": Boolean(value),
        disabled: Boolean(disabled),
        onPress: disabled ? undefined : () => onValueChange?.(!value),
        style: {
          width: 38,
          height: 22,
          borderRadius: 11,
          padding: 2,
          flexShrink: 0,
          backgroundColor: value ? LIGHT.foreground : "#d4d4d8",
          justifyContent: "center",
        },
      },
      React.createElement(RNW.View, {
        style: {
          width: 18,
          height: 18,
          borderRadius: 9,
          backgroundColor: "#ffffff",
          transform: [{ translateX: value ? 16 : 0 }],
        },
      }),
    ),
  );
}

export function SettingsSelect({ label, hint, error, value, options, onValueChange, disabled }) {
  const selected = (options ?? []).find((option) => option.value === value);
  return React.createElement(
    RNW.View,
    { style: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: LIGHT.border, opacity: disabled ? 0.65 : 1 } },
    React.createElement(RowLabel, { label, hint, error, disabled, block: true }),
    React.createElement(
      RNW.View,
      {
        "aria-label": label,
        accessibilityRole: "combobox",
        accessibilityState: { disabled: Boolean(disabled), expanded: false },
        style: {
          marginTop: 8,
          alignSelf: "flex-start",
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderRadius: 7,
          borderWidth: 1,
          borderColor: LIGHT.border,
          backgroundColor: LIGHT.surface0,
        },
      },
      React.createElement(RNW.Text, { style: { fontSize: 13, lineHeight: 18, color: LIGHT.foreground } }, selected?.label ?? String(value ?? "")),
      React.createElement(RNW.Text, { style: { fontSize: 11, lineHeight: 16, color: LIGHT.foregroundMuted } }, "▾"),
    ),
  );
}
