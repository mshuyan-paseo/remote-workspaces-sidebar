/**
 * R160 real react-native-web entry used only by tests/r160-mobile-ui-v3.test.mjs.
 *
 * Every component is the genuine react-native-web export. Pressable is wrapped
 * solely to record the hitSlop/aria props the production component passed:
 * react-native-web intentionally ignores `hitSlop` (native hit testing owns it),
 * so the browser test pairs the REAL rendered DOM box with the REAL declared
 * hitSlop to compute the effective touch target. No layout or styling is altered.
 */
import * as RNW from "react-native-web";
import React, { forwardRef } from "react";

export const ActivityIndicator = RNW.ActivityIndicator;
export const Animated = RNW.Animated;
export const AppState = RNW.AppState;
export const Dimensions = RNW.Dimensions;
export const Easing = RNW.Easing;
export const FlatList = RNW.FlatList;
export const I18nManager = RNW.I18nManager;
export const Image = RNW.Image;
export const Keyboard = RNW.Keyboard;
export const Linking = RNW.Linking;
export const Modal = RNW.Modal;
export const Platform = RNW.Platform;
export const RefreshControl = RNW.RefreshControl;
export const ScrollView = RNW.ScrollView;
export const StyleSheet = RNW.StyleSheet;
export const Switch = RNW.Switch;
export const Text = RNW.Text;
export const TextInput = RNW.TextInput;
export const TouchableHighlight = RNW.TouchableHighlight;
export const TouchableOpacity = RNW.TouchableOpacity;
export const TouchableWithoutFeedback = RNW.TouchableWithoutFeedback;
export const View = RNW.View;
export const useColorScheme = RNW.useColorScheme;
export const useWindowDimensions = RNW.useWindowDimensions;

export const Pressable = forwardRef(function R160RecordedPressable(props, ref) {
  const { hitSlop, testID, accessibilityLabel, accessibilityRole, accessibilityState, "aria-expanded": ariaExpanded, "aria-selected": ariaSelected } = props;
  const bucket = (window.__r160PressableProps ??= {});
  const key = testID || accessibilityLabel;
  if (key) {
    bucket[key] = {
      testID: testID ?? null,
      label: accessibilityLabel ?? null,
      role: accessibilityRole ?? null,
      hitSlop: hitSlop ?? null,
      ariaExpanded: ariaExpanded ?? null,
      ariaSelected: ariaSelected ?? null,
      accessibilityState: accessibilityState ?? null,
    };
  }
  return React.createElement(RNW.Pressable, { ...props, ref });
});

export default RNW;
