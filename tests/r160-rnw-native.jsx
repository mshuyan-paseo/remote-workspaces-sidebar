/**
 * R160 r3 — repo-self-contained React DOM / React Native light shim used only
 * by the R160 Edge suites (tests/r160-mobile-ui-v3.test.mjs and
 * tests/r160-mobile-ui-v3-r2.test.mjs).
 *
 * BLOCKER FIX Y1: this file intentionally imports ZERO third-party RN runtime.
 * `react-native-web` is NOT declared in package.json / package-lock.json, so a
 * clean `npm ci && npm test` must never resolve it. Every primitive below is
 * rendered with the already-declared `react` / `react-dom` dependency and real
 * browser CSS, so the tests still measure and click genuine DOM in Microsoft
 * Edge at 390×844.
 *
 * Fidelity notes (matches the subset of RNW 0.21.2 observable by the suites):
 *  - View → div with RNW's flex column / stretch / border-box / relative base;
 *  - Text → inline pre-wrap text node with RN font styles, numberOfLines=1 maps
 *    to a single-line ellipsis box, nested Text inherits;
 *  - Pressable → focusable accessible div with real click + hover/press states,
 *    cursor:pointer when enabled; hitSlop is native-only and recorded by the
 *    wrapper below from the REAL production props;
 *  - ScrollView → outer scroll box + inner content container (horizontal or vertical);
 *  - Modal → fixed full-viewport overlay host; onLayout → real measured DOM rect;
 *  - StyleSheet → identity sheet + flatten, RN style arrays -> inline CSS,
 *    including transform arrays ({rotate:"…deg"}, {translateX:16}, {scale}) and
 *    fontVariant:["tabular-nums"] -> CSS fontVariantNumeric.
 * No layout, geometry, colour, accessibility or click is stubbed.
 */
import React, { forwardRef, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

// ---------------------------------------------------------------------------
// RN style -> CSS
// ---------------------------------------------------------------------------
const VIEW_BASE = {
  alignContent: "flex-start",
  alignItems: "stretch",
  backgroundColor: "transparent",
  borderColor: "black",
  borderStyle: "solid",
  borderWidth: 0,
  boxSizing: "border-box",
  display: "flex",
  flexBasis: "auto",
  flexDirection: "column",
  flexShrink: 0,
  listStyle: "none",
  margin: 0,
  minHeight: 0,
  minWidth: 0,
  padding: 0,
  position: "relative",
  textDecoration: "none",
  zIndex: 0,
};

const TEXT_BASE = {
  backgroundColor: "transparent",
  borderColor: "black",
  borderStyle: "solid",
  borderWidth: 0,
  boxSizing: "border-box",
  color: "black",
  display: "inline",
  flexShrink: 0,
  fontFamily: "System",
  fontSize: 14,
  fontStyle: "normal",
  fontWeight: "400",
  listStyle: "none",
  margin: 0,
  padding: 0,
  position: "relative",
  textAlign: "start",
  textDecoration: "none",
  whiteSpace: "pre-wrap",
  wordWrap: "break-word",
};

const SCROLL_COMMON = {
  flexGrow: 1,
  flexShrink: 1,
  transform: "translateZ(0)",
};

const SCROLL_VERTICAL = { flexDirection: "column", overflowX: "hidden", overflowY: "auto" };
const SCROLL_HORIZONTAL = { flexDirection: "row", overflowX: "auto", overflowY: "hidden" };
const MODAL_BASE = { position: "fixed", top: 0, right: 0, bottom: 0, left: 0, zIndex: 100, display: "flex", flexDirection: "column" };

export function flattenStyle(style, into = {}) {
  if (Array.isArray(style)) {
    for (const item of style) flattenStyle(item, into);
  } else if (style && typeof style === "object") {
    for (const key of Object.keys(style)) {
      if (style[key] !== undefined) into[key] = style[key];
    }
  }
  return into;
}

function transformToCss(value) {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return undefined;
  return value.flatMap((entry) => Object.entries(entry ?? {}).map(([kind, raw]) => {
    if (raw === undefined || raw === null) return "";
    if (kind === "translateX" || kind === "translateY") return `${kind}(${Number(raw)}px)`;
    if (kind === "translate") return Array.isArray(raw) ? `translate(${raw.map((n) => `${Number(n)}px`).join(",")})` : "";
    if (kind === "rotate" || kind === "skewX" || kind === "skewY") return `${kind}(${raw})`;
    if (kind === "perspective") return `perspective(${Number(raw)}px)`;
    return `${kind}(${raw})`;
  })).filter(Boolean).join(" ");
}

/** Converts RN style arrays/objects into a React inline CSS object. */
export function rnStyleToCss(style) {
  const flat = flattenStyle(style);
  const css = {};
  for (const [key, value] of Object.entries(flat)) {
    if (value === undefined || value === null || typeof value === "function") continue;
    switch (key) {
      case "transform": {
        const mapped = transformToCss(value);
        if (mapped !== undefined) css.transform = mapped;
        break;
      }
      case "fontVariant":
        css.fontVariantNumeric = Array.isArray(value) ? value.join(" ") : String(value);
        break;
      case "fontWeight":
        css.fontWeight = typeof value === "number" ? String(value) : value;
        break;
      // React treats numeric line-height as a unitless multiplier; RN treats it as px.
      case "lineHeight":
        css.lineHeight = typeof value === "number" ? `${value}px` : value;
        break;
      // RN logical shorthands have no CSS equivalent and must be expanded.
      case "paddingHorizontal":
        css.paddingLeft = value;
        css.paddingRight = value;
        break;
      case "paddingVertical":
        css.paddingTop = value;
        css.paddingBottom = value;
        break;
      case "marginHorizontal":
        css.marginLeft = value;
        css.marginRight = value;
        break;
      case "marginVertical":
        css.marginTop = value;
        css.marginBottom = value;
        break;
      case "paddingStart":
        css.paddingLeft = value;
        break;
      case "paddingEnd":
        css.paddingRight = value;
        break;
      case "marginStart":
        css.marginLeft = value;
        break;
      case "marginEnd":
        css.marginRight = value;
        break;
      // RN-only native shadow/elevation hints have no direct computed-style contract in these tests.
      case "shadowColor":
      case "shadowOffset":
      case "shadowOpacity":
      case "shadowRadius":
      case "elevation":
      case "textShadowOffset":
      case "textShadowRadius":
      case "writingDirection":
      case "includeFontPadding":
      case "verticalAlign":
        break;
      default:
        css[key] = value;
    }
  }
  return css;
}

// ---------------------------------------------------------------------------
// Refs / accessibility / layout
// ---------------------------------------------------------------------------
function useDomRef(forwardedRef) {
  const nodeRef = useRef(null);
  const setRef = useCallback((node) => {
    nodeRef.current = node;
    if (typeof forwardedRef === "function") forwardedRef(node);
    else if (forwardedRef && typeof forwardedRef === "object") forwardedRef.current = node;
  }, [forwardedRef]);
  return [nodeRef, setRef];
}

function useOnLayout(nodeRef, onLayout) {
  const latest = useRef(onLayout);
  latest.current = onLayout;
  useLayoutEffect(() => {
    const node = nodeRef.current;
    if (!node || typeof onLayout !== "function") return undefined;
    let frame = 0;
    const report = () => {
      const r = node.getBoundingClientRect();
      if (r.width > 0 || r.height > 0) {
        latest.current?.({ nativeEvent: { layout: { x: r.left, y: r.top, width: r.width, height: r.height } } });
      }
    };
    frame = requestAnimationFrame(report);
    let observer = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(report);
      });
      observer.observe(node);
    }
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [nodeRef, onLayout]);
}

function domAttrs(props) {
  const attrs = {};
  if (props.testID !== undefined) attrs["data-testid"] = props.testID;
  const id = props.nativeID ?? props.id;
  if (id !== undefined) attrs.id = id;
  const role = props.accessibilityRole ?? props.role;
  if (role !== undefined) attrs.role = role;
  const label = props.accessibilityLabel ?? props["aria-label"];
  if (label !== undefined) attrs["aria-label"] = label;
  if (props.tabIndex !== undefined) attrs.tabIndex = props.tabIndex;
  if (props.dir !== undefined) attrs.dir = props.dir;
  if (props.title !== undefined) attrs.title = props.title;
  if (props.href !== undefined) attrs.href = props.href;
  if (props.target !== undefined) attrs.target = props.target;
  for (const key of Object.keys(props)) {
    if (!key.startsWith("aria-") && !key.startsWith("data-")) continue;
    const value = props[key];
    if (value === undefined || value === null) continue;
    attrs[key] = value;
  }
  return attrs;
}

// ---------------------------------------------------------------------------
// View / Text / Pressable
// ---------------------------------------------------------------------------
export const View = forwardRef(function View(props, ref) {
  const { children, style, pointerEvents, onLayout } = props;
  const [nodeRef, setRef] = useDomRef(ref);
  useOnLayout(nodeRef, onLayout);
  const attrs = domAttrs(props);
  const base = pointerEvents !== undefined && flattenStyle(style).pointerEvents === undefined
    ? [VIEW_BASE, { pointerEvents: pointerEvents === "box-none" ? "none" : pointerEvents }]
    : [VIEW_BASE];
  return React.createElement("div", { ...attrs, ref: setRef, style: rnStyleToCss([...base, style]) }, children);
});

export const Text = forwardRef(function Text(props, ref) {
  const { children, style, numberOfLines, onLayout, onPress } = props;
  const [nodeRef, setRef] = useDomRef(ref);
  useOnLayout(nodeRef, onLayout);
  const attrs = domAttrs(props);
  let clamp = null;
  if (numberOfLines === 1) {
    clamp = { maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", wordWrap: "normal" };
  } else if (typeof numberOfLines === "number" && numberOfLines > 1) {
    clamp = { display: "-webkit-box", maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", WebkitBoxOrient: "vertical", WebkitLineClamp: numberOfLines };
  }
  if (typeof onPress === "function") {
    attrs.onClick = onPress;
    attrs.tabIndex = props.tabIndex ?? 0;
  }
  return React.createElement("div", { ...attrs, ref: setRef, style: rnStyleToCss([TEXT_BASE, style, clamp]) }, children);
});

const RawPressable = forwardRef(function Pressable(props, ref) {
  const { children, style, onPress, disabled = false, hitSlop, onLayout } = props;
  const [nodeRef, setRef] = useDomRef(ref);
  useOnLayout(nodeRef, onLayout);
  const [pressed, setPressed] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const attrs = domAttrs(props);
  const isDisabled = Boolean(disabled);
  if (isDisabled) attrs["aria-disabled"] = true;
  else delete attrs["aria-disabled"];
  attrs.tabIndex = isDisabled ? -1 : (props.tabIndex ?? 0);
  const resolvedStyle = typeof style === "function" ? style({ pressed, hovered, focused, disabled: isDisabled }) : style;
  return React.createElement("div", {
    ...attrs,
    ref: setRef,
    style: rnStyleToCss([
      VIEW_BASE,
      isDisabled ? null : { cursor: "pointer", touchAction: "manipulation" },
      resolvedStyle,
    ]),
    onClick: (event) => {
      if (isDisabled) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      onPress?.(event);
    },
    onMouseEnter: (event) => {
      if (isDisabled) return;
      setHovered(true);
      props.onHoverIn?.(event);
    },
    onMouseLeave: (event) => {
      setHovered(false);
      setPressed(false);
      props.onHoverOut?.(event);
    },
    onMouseDown: (event) => {
      if (isDisabled) return;
      setPressed(true);
      props.onPressIn?.(event);
    },
    onMouseUp: (event) => {
      if (isDisabled) return;
      setPressed(false);
      props.onPressOut?.(event);
    },
    onFocus: (event) => {
      setFocused(true);
      props.onFocus?.(event);
    },
    onBlur: (event) => {
      setFocused(false);
      props.onBlur?.(event);
    },
    onKeyDown: (event) => {
      if (props.onKeyPress) props.onKeyPress(event);
      if (!props.onKeyPress && !isDisabled && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        onPress?.(event);
      }
    },
  }, children);
});

/**
 * Records the hitSlop/aria props the production component actually passed.
 * This shim (just like RNW on the web) does not enlarge the DOM box for native
 * `hitSlop`; tests pair the REAL rendered DOM box with the REAL declared value.
 */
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
  return React.createElement(RawPressable, { ...props, ref });
});

// ---------------------------------------------------------------------------
// ScrollView / Modal / ActivityIndicator / small native API surface
// ---------------------------------------------------------------------------
export const ScrollView = forwardRef(function ScrollView(props, ref) {
  const { children, horizontal = false, style, contentContainerStyle, onLayout } = props;
  const [nodeRef, setRef] = useDomRef(ref);
  useOnLayout(nodeRef, onLayout);
  const attrs = domAttrs(props);
  const outer = rnStyleToCss([VIEW_BASE, SCROLL_COMMON, horizontal ? SCROLL_HORIZONTAL : SCROLL_VERTICAL, style]);
  const inner = rnStyleToCss([VIEW_BASE, horizontal ? { flexDirection: "row" } : null, props.centerContent ? { justifyContent: "center", flexGrow: 1 } : null, contentContainerStyle]);
  return React.createElement(
    "div",
    { ...attrs, ref: setRef, style: outer },
    React.createElement("div", { "data-testid": props.testID ? `${props.testID}-content` : undefined, style: inner }, children),
  );
});

export function Modal(props) {
  const { visible = true, children, testID } = props;
  if (!visible) return null;
  const attrs = domAttrs({ ...props, accessibilityRole: props.accessibilityRole ?? "dialog" });
  const element = React.createElement("div", { ...attrs, "data-testid": testID, style: rnStyleToCss([MODAL_BASE, props.style]) }, children);
  // Match RNW's ModalPortal: overlays live under document.body outside the app
  // root's stacking context so the backdrop/drawer truly cover the sidebar.
  return typeof document !== "undefined" ? createPortal(element, document.body) : element;
}

export const ActivityIndicator = forwardRef(function ActivityIndicator(props, ref) {
  const { color, size, style, testID } = props;
  const pixels = size === "large" ? 36 : 20;
  return React.createElement(
    "div",
    {
      ...domAttrs({ ...props, accessibilityRole: props.accessibilityRole ?? "progressbar" }),
      "data-testid": testID,
      ref,
      style: rnStyleToCss([{ display: "inline-flex", width: pixels, height: pixels, alignItems: "center", justifyContent: "center", flexShrink: 0 }, style]),
    },
    React.createElement("div", {
      "aria-hidden": true,
      style: rnStyleToCss({ width: "100%", height: "100%", borderRadius: "50%", borderWidth: 2, borderStyle: "solid", borderColor: color ?? "#8a8a8a", borderTopColor: "transparent" }),
    }),
  );
});

export const Platform = {
  OS: "web",
  Version: typeof navigator !== "undefined" ? navigator.userAgent : "",
  select(spec) {
    if (spec == null) return undefined;
    if ("web" in spec) return spec.web;
    if ("default" in spec) return spec.default;
    return undefined;
  },
};

export const StyleSheet = {
  hairlineWidth: 1,
  absoluteFill: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
  absoluteFillObject: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
  create(styles) { return styles; },
  flatten(style) { return flattenStyle(style); },
  compose(a, b) { return [a, b]; },
};

const appStateListeners = new Set();
export const AppState = {
  currentState: "active",
  addEventListener(type, handler) {
    if (type === "change" && typeof handler === "function") appStateListeners.add(handler);
    return { remove: () => appStateListeners.delete(handler) };
  },
  removeEventListener(type, handler) {
    if (type === "change") appStateListeners.delete(handler);
  },
};

function currentWindowDimensions() {
  if (typeof window === "undefined") return { width: 0, height: 0, scale: 1, fontScale: 1 };
  return { width: window.innerWidth, height: window.innerHeight, scale: window.devicePixelRatio || 1, fontScale: 1 };
}

export const Dimensions = {
  get(dim) {
    const dims = currentWindowDimensions();
    return dims[dim] ?? dims.window ?? dims;
  },
  addEventListener(type, handler) {
    if (typeof window === "undefined") return { remove() {} };
    const listener = () => handler?.({ window: currentWindowDimensions(), screen: currentWindowDimensions() });
    window.addEventListener("resize", listener);
    return { remove: () => window.removeEventListener("resize", listener) };
  },
};

export function useWindowDimensions() {
  const [dims, setDims] = useState(currentWindowDimensions);
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const update = () => setDims(currentWindowDimensions());
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return dims;
}

export function useColorScheme() { return "light"; }
export const I18nManager = { isRTL: false, doLeftAndRightSwapInRTL: true, allowRTL() {}, forceRTL() {}, swapLeftAndRightInRTL() {} };
export const Keyboard = { dismiss() {}, isVisible() { return false; }, addListener() { return { remove() {} }; }, removeAllListeners() {}, removeListener() {} };
export const Linking = { openURL: () => Promise.resolve(true), canOpenURL: () => Promise.resolve(true), getInitialURL: () => Promise.resolve(null), addEventListener: () => ({ remove() {} }), removeEventListener() {} };
const easingFn = (t) => t;
export const Easing = { linear: easingFn, ease: easingFn, quad: easingFn, cubic: easingFn, sin: easingFn, out: (fn) => fn, in: (fn) => fn, inOut: (fn) => fn, bounce: easingFn, elastic: easingFn, bezier: () => easingFn };
export const Animated = {
  View,
  Text,
  Image: View,
  ScrollView,
  createAnimatedComponent: (component) => component,
  Value: class AnimatedValue { constructor(value) { this.value = value; } setValue(value) { this.value = value; } interpolate() { return this; } },
  timing: () => ({ start(callback) { callback?.({ finished: true }); }, stop() {} }),
  spring: () => ({ start(callback) { callback?.({ finished: true }); }, stop() {} }),
  parallel: () => ({ start(callback) { callback?.({ finished: true }); }, stop() {} }),
  sequence: () => ({ start(callback) { callback?.({ finished: true }); }, stop() {} }),
};
export const RefreshControl = View;
export const FlatList = forwardRef(function FlatList({ data = [], renderItem, keyExtractor, ListEmptyComponent, ListHeaderComponent, ListFooterComponent, ...rest }, ref) {
  const rows = data.map((item, index) => React.createElement(React.Fragment, { key: keyExtractor ? keyExtractor(item, index) : String(index) }, renderItem?.({ item, index })));
  const header = typeof ListHeaderComponent === "function" ? React.createElement(ListHeaderComponent) : ListHeaderComponent;
  const footer = typeof ListFooterComponent === "function" ? React.createElement(ListFooterComponent) : ListFooterComponent;
  const empty = data.length === 0 ? (typeof ListEmptyComponent === "function" ? React.createElement(ListEmptyComponent) : ListEmptyComponent) : null;
  return React.createElement(View, { ...rest, ref }, header, empty, rows, footer);
});
export const Image = forwardRef(function Image({ source, style, testID, accessibilityLabel, ...rest }, ref) {
  return React.createElement("img", { ref, "data-testid": testID, "aria-label": accessibilityLabel, alt: accessibilityLabel ?? "", src: typeof source === "string" ? source : source?.uri, style: rnStyleToCss([{ display: "block" }, style]), ...rest });
});
export const Switch = forwardRef(function Switch(props, ref) {
  return React.createElement(RawPressable, {
    ...props,
    ref,
    accessibilityRole: props.accessibilityRole ?? "switch",
    onPress: () => props.onValueChange?.(!props.value),
  });
});
export const TextInput = forwardRef(function TextInput({ value, defaultValue, onChangeText, placeholder, style, testID, accessibilityLabel, editable = true, multiline, ...rest }, ref) {
  const common = { ref, "data-testid": testID, "aria-label": accessibilityLabel, placeholder, style: rnStyleToCss([{ borderWidth: 1, borderStyle: "solid", borderColor: "#d4d4d8", paddingHorizontal: 8, paddingVertical: 6 }, style]) };
  if (multiline) return React.createElement("textarea", { ...common, value, defaultValue, disabled: editable === false, onChange: (event) => onChangeText?.(event.target.value) });
  return React.createElement("input", { ...common, value, defaultValue, disabled: editable === false, onChange: (event) => onChangeText?.(event.target.value) });
});
export const TouchableOpacity = Pressable;
export const TouchableHighlight = Pressable;
export const TouchableWithoutFeedback = Pressable;

export default {
  ActivityIndicator, Animated, AppState, Dimensions, Easing, FlatList, I18nManager, Image, Keyboard, Linking, Modal, Platform,
  Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableHighlight, TouchableOpacity,
  TouchableWithoutFeedback, View, useColorScheme, useWindowDimensions,
};
