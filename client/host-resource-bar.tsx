/**
 * R149 — mobile-only integrated multi-host resource bar (Style A final).
 *
 * Display boundary: native iOS/Android, compact layout, or narrow viewport
 * (≤640px). Wide PC desktop renders nothing (PC uses cross-host-orchestrator's
 * addSidebarFooterItem instead, so the two never duplicate).
 *
 * Visual: same surface as the official quota bar/sidebar (theme.colors.surface0),
 * frameless, only a 1px hairline above the search box. Default collapsed single
 * line shows every ready host with a status-colored dot; expanded rows are one
 * big press target: any click opens the detail bottom sheet. All touch targets
 * are ≥44px. Preferences are strictly in memory; polling only while mounted,
 * mobile-eligible and visible; unmount/hide cancels timers and late responses.
 */
import {
  AppState,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_HOST_RESOURCE_REFRESH_SEC,
  HOST_RESOURCE_REFRESH_OPTIONS_SEC,
  HOST_RESOURCE_SUMMARY_BADGE_PADDING,
  HOST_RESOURCE_SUMMARY_CHIP_GAP,
  HostResourceMonitor,
  type HostMetricSeverity,
  type HostResourceMonitorState,
  type HostResourcePreferences,
  type HostResourceRefreshSec,
  type HostResourceSample,
  type HostResourceThemeColors,
  formatCpuMemPair,
  formatCpuDetailUsage,
  formatCpuUsedTotal,
  formatMemUsedTotal,
  hostResourceColor,
  hostResourceSeverity,
  measureHostResourceSummaryTextWidth,
  metricSeverity,
  planHostResourceSummaryChips,
  readHostResourcePreferences,
  readyCpuPercent,
  readyMemPercent,
  shouldRenderHostResourceBar,
  shortHostNames,
  writeHostResourcePreferences,
} from "./host-resource-monitor.ts";

export interface MobileHostResourceBarTheme {
  readonly colors: HostResourceThemeColors & {
    readonly surface0: string;
    readonly surface1: string;
    readonly surface2: string;
    readonly border: string;
    readonly foreground: string;
    readonly foregroundMuted: string;
  };
}

export interface MobileHostResourceHost {
  readonly serverId: string;
  readonly label: string;
  readonly status: string;
}

export interface MobileHostResourceBarProps {
  readonly hosts: readonly MobileHostResourceHost[];
  readonly theme: MobileHostResourceBarTheme;
  readonly layout?: { readonly compact?: boolean; readonly platform?: string };
}

const TOUCH_TARGET_SIZE = 44;

interface DocumentLike {
  readonly visibilityState?: string;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

function hostDocument(): DocumentLike | null {
  try {
    const candidate = (globalThis as unknown as { document?: DocumentLike }).document;
    return candidate ?? null;
  } catch {
    return null;
  }
}

function documentVisible(): boolean {
  try {
    const doc = hostDocument();
    if (doc && typeof doc.visibilityState === "string") {
      return doc.visibilityState !== "hidden";
    }
  } catch {
    // DOM unavailable (native) — AppState below is authoritative.
  }
  return true;
}

function appStateVisible(state: string | null | undefined): boolean {
  return state !== "background" && state !== "inactive";
}

function currentAppState(): string | null | undefined {
  try {
    return (AppState as { currentState?: string | null }).currentState;
  } catch {
    return "active";
  }
}

function percentText(percent: number | null): string {
  return percent === null ? "--%" : `${percent}%`;
}

function ResourceMetricRow({
  kind,
  sid,
  snapshot,
  theme,
}: {
  kind: "cpu" | "mem";
  sid: string;
  snapshot: HostResourceSample["snapshot"];
  theme: MobileHostResourceBarTheme;
}) {
  const colors = theme.colors;
  const percent = kind === "cpu" ? readyCpuPercent(snapshot) : readyMemPercent(snapshot);
  const severity: HostMetricSeverity = metricSeverity(percent);
  const fillColor = percent === null ? colors.foregroundMuted : hostResourceColor(colors, severity);
  const fillWidth: `${number}%` = percent === null ? "0%" : `${percent}%`;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Text style={{ width: 26, fontSize: 10, lineHeight: 14, color: colors.foregroundMuted }}>
        {kind === "cpu" ? "CPU" : "内存"}
      </Text>
      <View
        testID={`host-resource-${kind}-bar-${sid}`}
        style={{ flex: 1, height: 4, borderRadius: 999, backgroundColor: colors.surface2, overflow: "hidden" }}
      >
        <View
          testID={`host-resource-${kind}-fill-${sid}`}
          style={{ width: fillWidth, height: 4, borderRadius: 999, backgroundColor: fillColor }}
        />
      </View>
      <Text
        style={{
          width: 34,
          textAlign: "right",
          fontSize: 10,
          lineHeight: 14,
          color: percent === null ? colors.foregroundMuted : colors.foreground,
        }}
      >
        {percentText(percent)}
      </Text>
    </View>
  );
}

function ResourceDrawerHost({ sample, theme }: { sample: HostResourceSample; theme: MobileHostResourceBarTheme }) {
  const colors = theme.colors;
  const { snapshot } = sample;
  const dotColor = hostResourceColor(colors, hostResourceSeverity(snapshot));
  const cpuPercent = readyCpuPercent(snapshot);
  const memPercent = readyMemPercent(snapshot);
  return (
    <View testID={`host-resource-detail-${sample.serverId}`} style={{ gap: 2, paddingVertical: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Text style={{ fontSize: 11, lineHeight: 16, color: dotColor }}>●</Text>
        <Text
          testID={`host-resource-detail-name-${sample.serverId}`}
          style={{ flexShrink: 1, minWidth: 0, fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.foreground }}
        >
          {sample.label}
        </Text>
      </View>
      <Text style={{ fontSize: 11, lineHeight: 16, color: colors.foreground }}>
        {`CPU：${formatCpuDetailUsage(snapshot)} · ${percentText(cpuPercent)}`}
      </Text>
      <Text style={{ fontSize: 11, lineHeight: 16, color: colors.foreground }}>
        {`内存：${formatMemUsedTotal(snapshot)} · ${percentText(memPercent)}`}
      </Text>
      <Text style={{ fontSize: 10, lineHeight: 14, color: colors.foregroundMuted }}>
        {`容器限额：${snapshot.containerCapped ? "是" : "否"}`}
      </Text>
    </View>
  );
}

function ResourceDetailDrawer({
  samples,
  theme,
  intervalSec,
  loading,
  onSelectInterval,
  onRefresh,
  onClose,
}: {
  samples: readonly HostResourceSample[];
  theme: MobileHostResourceBarTheme;
  intervalSec: HostResourceRefreshSec;
  loading: boolean;
  onSelectInterval: (sec: HostResourceRefreshSec) => void;
  onRefresh: () => void;
  onClose: () => void;
}) {
  const colors = theme.colors;
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose}>
      <View
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: "rgba(0, 0, 0, 0.45)",
          justifyContent: "flex-end",
        }}
      >
        <Pressable
          testID="host-resource-backdrop"
          accessibilityRole="button"
          accessibilityLabel="关闭资源面板"
          onPress={onClose}
          style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 0 }}
        />
        <View
          testID="host-resource-drawer"
          style={{
            width: "100%",
            maxHeight: "86%",
            zIndex: 1,
            backgroundColor: colors.surface1,
            borderTopLeftRadius: 16,
            borderTopRightRadius: 16,
            borderTopWidth: 1,
            borderTopColor: colors.border,
            paddingHorizontal: 14,
            paddingTop: 8,
            paddingBottom: 14,
            gap: 8,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text style={{ flex: 1, fontSize: 15, lineHeight: 20, fontWeight: "700", color: colors.foreground }}>
              主机资源详情
            </Text>
            <Pressable
              testID="host-resource-close"
              accessibilityRole="button"
              accessibilityLabel="关闭"
              onPress={onClose}
              style={{ minWidth: TOUCH_TARGET_SIZE, minHeight: TOUCH_TARGET_SIZE, alignItems: "center", justifyContent: "center" }}
            >
              <Text style={{ fontSize: 12, fontWeight: "600", color: colors.foreground }}>关闭</Text>
            </Pressable>
          </View>
          <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ gap: 4, paddingBottom: 2 }}>
            {samples.map((sample) => (
              <ResourceDrawerHost key={sample.serverId} sample={sample} theme={theme} />
            ))}
          </ScrollView>
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={{ fontSize: 11, color: colors.foregroundMuted }}>刷新周期</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                {HOST_RESOURCE_REFRESH_OPTIONS_SEC.map((sec) => {
                  const selected = sec === intervalSec;
                  return (
                    <Pressable
                      key={sec}
                      testID={`host-resource-interval-${sec}`}
                      accessibilityRole="button"
                      accessibilityLabel={`刷新周期 ${sec} 秒`}
                      accessibilityState={{ selected }}
                      aria-selected={selected}
                      onPress={() => onSelectInterval(sec)}
                      style={{
                        minWidth: TOUCH_TARGET_SIZE,
                        minHeight: TOUCH_TARGET_SIZE,
                        alignItems: "center",
                        justifyContent: "center",
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: selected ? colors.foreground : colors.border,
                        backgroundColor: selected ? colors.surface2 : "transparent",
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: selected ? "700" : "400",
                          color: selected ? colors.foreground : colors.foregroundMuted,
                        }}
                      >
                        {`${sec}s`}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
            <Pressable
              testID="host-resource-refresh"
              accessibilityRole="button"
              accessibilityLabel="手动刷新"
              onPress={onRefresh}
              style={{
                minWidth: TOUCH_TARGET_SIZE,
                minHeight: TOUCH_TARGET_SIZE,
                alignItems: "center",
                justifyContent: "center",
                borderRadius: 8,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface2,
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: "600", color: colors.foreground }}>
                {loading ? "刷新中…" : "手动刷新"}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

export function MobileHostResourceBar({ hosts, theme, layout }: MobileHostResourceBarProps) {
  const dimensions = useWindowDimensions();
  const viewportWidth = typeof dimensions?.width === "number" ? dimensions.width : null;
  const mobile = shouldRenderHostResourceBar({
    platformOS: Platform.OS,
    layoutPlatform: layout?.platform ?? null,
    compact: layout?.compact ?? false,
    viewportWidth,
  });
  const [prefs, setPrefs] = useState<HostResourcePreferences>(() => readHostResourcePreferences());
  const [monitorState, setMonitorState] = useState<HostResourceMonitorState>(() => ({
    results: [], samples: [], loading: false, lastUpdatedAt: null,
  }));
  const [appVisible, setAppVisible] = useState<boolean>(() => appStateVisible(currentAppState()));
  const [docVisible, setDocVisible] = useState<boolean>(() => documentVisible());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [measuredSummaryWidth, setMeasuredSummaryWidth] = useState<number | null>(null);
  const monitorRef = useRef<HostResourceMonitor | null>(null);
  const handleSummaryLayout = useCallback((event: { nativeEvent?: { layout?: { width?: number } } }) => {
    const width = event?.nativeEvent?.layout?.width;
    if (typeof width !== "number" || !Number.isFinite(width) || width <= 0) return;
    const rounded = Math.round(width * 10) / 10;
    setMeasuredSummaryWidth((previous) => (previous !== null && Math.abs(previous - rounded) < 0.5 ? previous : rounded));
  }, []);

  useEffect(() => {
    const monitor = new HostResourceMonitor({ onChange: (state) => setMonitorState(state) });
    monitorRef.current = monitor;
    setMonitorState(monitor.getState());
    return () => {
      monitor.dispose();
      if (monitorRef.current === monitor) monitorRef.current = null;
    };
  }, []);
  useEffect(() => {
    monitorRef.current?.setHosts(hosts);
  }, [hosts]);
  useEffect(() => {
    monitorRef.current?.setIntervalSec(prefs.intervalSec);
  }, [prefs.intervalSec]);
  useEffect(() => {
    monitorRef.current?.setActive(mobile && appVisible && docVisible);
  }, [mobile, appVisible, docVisible]);

  useEffect(() => {
    const update = () => setDocVisible(documentVisible());
    update();
    try {
      const doc = hostDocument();
      if (doc && typeof doc.addEventListener === "function") {
        doc.addEventListener("visibilitychange", update);
        return () => doc.removeEventListener?.("visibilitychange", update);
      }
    } catch {
      // Native runtime without DOM: AppState drives visibility.
    }
    return undefined;
  }, []);
  useEffect(() => {
    const onChange = (next: unknown) => {
      if (typeof next === "string") setAppVisible(appStateVisible(next));
      else setAppVisible(appStateVisible(currentAppState()));
    };
    let subscription: { remove?: () => void } | undefined;
    try {
      const maybe = (AppState as { addEventListener?: (type: string, handler: (state: unknown) => void) => { remove?: () => void } }).addEventListener;
      if (typeof maybe === "function") subscription = maybe.call(AppState, "change", onChange);
    } catch {
      // AppState unavailable: document visibility (web) remains authoritative.
    }
    return () => {
      try { subscription?.remove?.(); } catch { /* best-effort native listener cleanup */ }
    };
  }, []);

  const samples = monitorState.samples;
  useEffect(() => {
    // Only leaving the mobile layout closes the drawer. Transient samples
    // fluctuations (e.g. a refresh/pool blip) must never discard the user's
    // explicit open intent; when samples return the same drawer stays open.
    if (!mobile) setDrawerOpen(false);
  }, [mobile]);

  const shortNames = useMemo(() => shortHostNames(samples.map((sample) => sample.label)), [samples]);
  // R148 reminder 1: budget the one-line summary against the measured row width and each
  // chip's real visual width (canvas measureText in browsers; deterministic estimate native).
  const summaryChipTexts = useMemo(() => samples.map((sample, index) => {
    const cpuPercent = readyCpuPercent(sample.snapshot);
    const memPercent = readyMemPercent(sample.snapshot);
    return `●${shortNames[index] ?? "?"} ${formatCpuMemPair(cpuPercent, memPercent)}`;
  }), [samples, shortNames]);
  const summaryPlan = useMemo(() => {
    const chipWidths = summaryChipTexts.map((text) => measureHostResourceSummaryTextWidth(text, 11, 500) + 0.8);
    const fallbackWidth = viewportWidth !== null && Number.isFinite(viewportWidth) && viewportWidth > 0 ? Math.max(0, viewportWidth - 20) : 0;
    const availableWidth = measuredSummaryWidth ?? fallbackWidth;
    return planHostResourceSummaryChips({
      availableWidth,
      chipWidths,
      badgeWidth: (hiddenCount) => measureHostResourceSummaryTextWidth(`+${hiddenCount}`, 10, 600) + HOST_RESOURCE_SUMMARY_BADGE_PADDING + 0.8,
    });
  }, [summaryChipTexts, measuredSummaryWidth, viewportWidth]);

  const toggleCollapsed = useCallback(() => {
    setPrefs((previous) => writeHostResourcePreferences({ collapsed: !previous.collapsed }));
  }, []);
  const openDrawer = useCallback(() => setDrawerOpen(true), []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  const selectInterval = useCallback((sec: HostResourceRefreshSec) => {
    setPrefs((previous) => writeHostResourcePreferences({ intervalSec: sec }));
  }, []);
  const manualRefresh = useCallback(() => {
    void monitorRef.current?.refresh();
  }, []);

  if (!mobile || samples.length === 0) return null;
  const colors = theme.colors;
  const collapsed = prefs.collapsed;
  return (
    <View
      testID="host-resource-bar"
      style={{ backgroundColor: colors.surface0, borderBottomWidth: 1, borderBottomColor: colors.border }}
    >
      <Pressable
        testID="host-resource-summary"
        accessibilityRole="button"
        accessibilityLabel={collapsed ? "主机资源摘要，点击展开" : "主机资源摘要，点击收起"}
        accessibilityState={{ expanded: !collapsed }}
        aria-expanded={!collapsed}
        onPress={toggleCollapsed}
        style={{
          minHeight: TOUCH_TARGET_SIZE,
          paddingHorizontal: 10,
          paddingVertical: 8,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
        }}
      >
        <View
          testID="host-resource-summary-row"
          onLayout={handleSummaryLayout}
          style={{ width: "100%", minWidth: 0, flexDirection: "row", alignItems: "center", gap: HOST_RESOURCE_SUMMARY_CHIP_GAP }}
        >
          {samples.slice(0, summaryPlan.visibleCount).map((sample, index) => {
            const cpuPercent = readyCpuPercent(sample.snapshot);
            const memPercent = readyMemPercent(sample.snapshot);
            const severity = hostResourceSeverity(sample.snapshot);
            const dotColor = hostResourceColor(colors, severity);
            const shortName = shortNames[index] ?? "?";
            return (
              <Text
                key={sample.serverId}
                style={{ fontSize: 11, lineHeight: 16, fontWeight: "500", color: colors.foreground }}
              >
                <Text style={{ color: dotColor }}>●</Text>
                {`${shortName} ${formatCpuMemPair(cpuPercent, memPercent)}`}
              </Text>
            );
          })}
          {summaryPlan.showBadge ? (
            <View
              testID="host-resource-overflow-badge"
              style={{
                height: 16,
                paddingHorizontal: HOST_RESOURCE_SUMMARY_BADGE_PADDING / 2,
                borderRadius: 999,
                backgroundColor: colors.surface2,
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <Text style={{ fontSize: 10, lineHeight: 14, fontWeight: "600", color: colors.foregroundMuted }}>
                {`+${summaryPlan.hiddenCount}`}
              </Text>
            </View>
          ) : null}
        </View>
      </Pressable>
      {!collapsed ? (
        <Pressable
          testID="host-resource-details"
          accessibilityRole="button"
          accessibilityLabel="查看主机资源用量"
          onPress={openDrawer}
          style={{ paddingHorizontal: 10, paddingTop: 2, paddingBottom: 6 }}
        >
          {samples.map((sample) => {
            const { snapshot } = sample;
            const severity = hostResourceSeverity(snapshot);
            const dotColor = hostResourceColor(colors, severity);
            return (
              <View
                key={sample.serverId}
                testID={`host-resource-row-${sample.serverId}`}
                style={{ minHeight: TOUCH_TARGET_SIZE, minWidth: 0, paddingVertical: 6, gap: 3, justifyContent: "center" }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 }}>
                  <Text style={{ flexShrink: 0, fontSize: 11, lineHeight: 16, color: dotColor }}>●</Text>
                  <Text
                    testID={`host-resource-name-${sample.serverId}`}
                    numberOfLines={1}
                    ellipsizeMode="tail"
                    style={{
                      flexGrow: 1,
                      flexShrink: 1,
                      flexBasis: 0,
                      minWidth: 0,
                      fontSize: 12,
                      lineHeight: 16,
                      fontWeight: "600",
                      color: colors.foreground,
                    }}
                  >
                    {sample.label}
                  </Text>
                  <Text
                    testID={`host-resource-used-${sample.serverId}`}
                    style={{ flexShrink: 0, fontSize: 10, lineHeight: 14, color: colors.foregroundMuted }}
                  >
                    {`${formatCpuUsedTotal(snapshot)} · ${formatMemUsedTotal(snapshot)}`}
                  </Text>
                </View>
                <ResourceMetricRow kind="cpu" sid={sample.serverId} snapshot={snapshot} theme={theme} />
                <ResourceMetricRow kind="mem" sid={sample.serverId} snapshot={snapshot} theme={theme} />
              </View>
            );
          })}
        </Pressable>
      ) : null}
      {drawerOpen ? (
        <ResourceDetailDrawer
          samples={samples}
          theme={theme}
          intervalSec={prefs.intervalSec ?? DEFAULT_HOST_RESOURCE_REFRESH_SEC}
          loading={monitorState.loading}
          onSelectInterval={selectInterval}
          onRefresh={manualRefresh}
          onClose={closeDrawer}
        />
      ) : null}
    </View>
  );
}
