/**
 * R149/R153 — mobile-only integrated multi-host resource bar + scheduler drawer.
 *
 * Display boundary: native iOS/Android, compact layout, or narrow viewport
 * (≤640px). Wide PC desktop renders nothing (PC uses cross-host-orchestrator's
 * addSidebarFooterItem instead, so the two never duplicate).
 *
 * R153 visual contract (approved 1:1 preview-mobile-v2) with R160 r1/r2 polish:
 *  - the bar lives in the native quota surface (theme.colors.surface2), frameless,
 *    with only a 1px bottom hairline;
 *  - top row: ~36px, 16px horizontal padding, up to four hosts in equal flex:1
 *    columns with one 6px gap; >4 hosts fold the tail into a compact +K badge;
 *    invisible vertical hitSlop keeps ≥44px touch; no status dots;
 *  - mobileResourceBarStyle persisted per device (shared/preferences, default bars):
 *      bars  — alias + dual vertical equalizer columns (CPU left, memory right,
 *              18px track / 5px column / 2.5px radius, fill bottom-up by real %)
 *      rings — alias + concentric pure-RN View arcs (CPU outer 24px, memory inner
 *              16px, 3px stroke, round caps, clockwise from 12 o'clock)
 *    both show right-side stacked CPU/memory 11px/500 tabular numbers; normal
 *    colors are foreground (CPU) / foregroundMuted (memory), only ≥65% warning
 *    and ≥85% soft red, and a high-load host alias follows its peak metric;
 *  - tapping anywhere on the top row opens the detail drawer directly. There is
 *    no intermediate expanded list or aria-expanded state on mobile;
 *  - drawer: full-width balanced two-column cards, optional R151 scheduler summary
 *    + pause/resume + owner-scoped doorbell cancel. Old CHO entries degrade to
 *    hardware-only cards with no scheduler strip and no errors.
 * Monitor preferences (interval/paused/collapsed legacy flag) are strictly in memory; polling only while mounted, mobile-eligible
 * and visible; unmount/hide cancels timers and late responses.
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
  HostResourceMonitor,
  type HostMetricSeverity,
  type HostResourceMonitorState,
  type HostResourcePreferences,
  type HostResourceRefreshSec,
  type HostResourceSample,
  type HostResourceThemeColors,
  type OrchestratorDoorbellView,
  type OrchestratorHostStatusTone,
  type OrchestratorHostView,
  type OrchestratorView,
  formatHostCpuCardUsage,
  formatHostMemCardUsage,
  formatHostMetricPercent,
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
import { Icon } from "@getpaseo/plugin/client/ui";
import type { MobileResourceBarStyle } from "../shared/preferences.ts";
import { isDarkColor } from "./tree-model.ts";

export interface MobileHostResourceBarTheme {
  readonly colors: HostResourceThemeColors & {
    readonly surface0: string;
    readonly surface1: string;
    readonly surface2: string;
    readonly border: string;
    readonly foreground: string;
    readonly foregroundMuted: string;
    readonly accent?: string;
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
  /** R160 r2: persisted graphical style; missing/unknown values default to bars. */
  readonly styleVariant?: MobileResourceBarStyle;
}

type ThemeColors = MobileHostResourceBarTheme["colors"];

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

// ---------------------------------------------------------------------------
// R153 restrained color system (theme tokens only, no hard-coded palette)
// ---------------------------------------------------------------------------
function softDangerColor(colors: ThemeColors): string {
  return colors.statusError ?? colors.statusDanger ?? colors.statusWarning;
}

/** Metric numeric/fill color: neutral foreground normally, amber ≥65, soft red ≥85. */
function metricColor(colors: ThemeColors, severity: HostMetricSeverity): string {
  switch (severity) {
    case "normal":
      return colors.foreground;
    case "warning":
      return colors.statusWarning;
    case "danger":
      return softDangerColor(colors);
    default:
      return colors.foregroundMuted;
  }
}

/** R151 statusTone → calm theme color. Controller/offline stay neutral like the approved preview. */
export function orchestratorToneColor(colors: ThemeColors, tone: OrchestratorHostStatusTone): string {
  switch (tone) {
    case "ok":
      return colors.statusSuccess;
    case "cool":
      return colors.accent ?? colors.foregroundMuted;
    case "busy":
      return colors.statusWarning;
    case "warn":
      return softDangerColor(colors);
    case "offline":
    case "controller":
      return colors.foregroundMuted;
    default:
      return colors.foregroundMuted;
  }
}

function withSoftAlpha(color: string, alphaHex: string): string | null {
  return /^#[0-9a-fA-F]{6}$/.test(color) ? `${color}${alphaHex}` : null;
}

function toneBackground(colors: ThemeColors, tone: OrchestratorHostStatusTone): string {
  if (tone === "offline" || tone === "controller") return colors.surface2;
  return withSoftAlpha(orchestratorToneColor(colors, tone), "26") ?? colors.surface2;
}

function degradedDotColor(colors: ThemeColors, snapshot: HostResourceSample["snapshot"], containerCapped: boolean): string {
  if (containerCapped) return colors.foregroundMuted;
  const severity = hostResourceSeverity(snapshot);
  if (severity === "normal") return colors.statusSuccess;
  if (severity === "warning") return colors.statusWarning;
  if (severity === "danger") return softDangerColor(colors);
  return colors.foregroundMuted;
}

// ---------------------------------------------------------------------------
// R160 r2: graphical mobile resource bar (bars equalizer | concentric rings)
// ---------------------------------------------------------------------------
interface ResourceMeterModel {
  readonly serverId: string;
  readonly shortName: string;
  readonly cpuPercent: number | null;
  readonly memPercent: number | null;
  readonly cpuText: string;
  readonly memText: string;
  readonly cpuSeverity: HostMetricSeverity;
  readonly memSeverity: HostMetricSeverity;
  readonly peakSeverity: HostMetricSeverity;
}

const METER_ALIAS_FONT_SIZE = 14;
const METER_ALIAS_FONT_WEIGHT = 400;
const METER_VALUE_FONT_SIZE = 11;
const METER_VALUE_FONT_WEIGHT = 500;
const METER_VALUE_LINE_HEIGHT = 12;
// Fixed floor fits three tabular digits ("100") so a mixed 100 / two-digit row
// never drifts by subpixel glyph-width differences (r3 Z1).
const METER_VALUE_MIN_WIDTH = 22;
const METER_ITEM_GAP = 6;
const METER_INTERNAL_GAP = 5;
const METER_TRACK_LIGHT = "#dedee3";
const BAR_COLUMN_WIDTH = 5;
const BAR_COLUMN_HEIGHT = 18;
const BAR_COLUMN_RADIUS = 2.5;
const BAR_COLUMN_GAP = 4;
const RING_OUTER_DIAMETER = 24;
const RING_INNER_DIAMETER = 16;
const RING_STROKE_WIDTH = 3;

function unavailableValue(): string {
  return "—";
}

function formatMeterValue(percent: number | null): string {
  return percent === null ? unavailableValue() : String(percent);
}

/** Normal bars/arcs use the theme foreground hierarchy (CPU stronger, memory softer), never a semantic accent. */
function meterMetricColor(colors: ThemeColors, kind: "cpu" | "mem", severity: HostMetricSeverity): string {
  switch (severity) {
    case "warning":
      return colors.statusWarning;
    case "danger":
      return softDangerColor(colors);
    case "normal":
      return kind === "cpu" ? colors.foreground : colors.foregroundMuted;
    default:
      return colors.foregroundMuted;
  }
}

function meterAliasColor(colors: ThemeColors, peak: HostMetricSeverity): string {
  if (peak === "warning") return colors.statusWarning;
  if (peak === "danger") return softDangerColor(colors);
  return colors.foregroundMuted;
}

/** Light tracks are the approved #dedee3; dark tracks follow a translucent border token. */
function meterTrackColor(colors: ThemeColors): string {
  if (!isDarkColor(colors.surface0)) return METER_TRACK_LIGHT;
  return withSoftAlpha(colors.border, "80") ?? colors.border;
}

function MeterValues({ meter, colors }: { meter: ResourceMeterModel; colors: ThemeColors }) {
  const cpuColor = meterMetricColor(colors, "cpu", meter.cpuSeverity);
  const memColor = meterMetricColor(colors, "mem", meter.memSeverity);
  return (
    <View testID={`host-resource-values-${meter.serverId}`} style={{ flexDirection: "column", alignItems: "flex-start", justifyContent: "center", flexShrink: 0 }}>
      <Text
        testID={`host-resource-value-cpu-${meter.serverId}`}
        style={{
          minWidth: METER_VALUE_MIN_WIDTH,
          fontSize: METER_VALUE_FONT_SIZE,
          lineHeight: METER_VALUE_LINE_HEIGHT,
          fontWeight: "500",
          fontVariant: ["tabular-nums"],
          color: cpuColor,
        }}
      >
        {meter.cpuText}
      </Text>
      <Text
        testID={`host-resource-value-mem-${meter.serverId}`}
        style={{
          minWidth: METER_VALUE_MIN_WIDTH,
          fontSize: METER_VALUE_FONT_SIZE,
          lineHeight: METER_VALUE_LINE_HEIGHT,
          fontWeight: "500",
          fontVariant: ["tabular-nums"],
          color: memColor,
        }}
      >
        {meter.memText}
      </Text>
    </View>
  );
}

function DualColumnBars({ meter, colors }: { meter: ResourceMeterModel; colors: ThemeColors }) {
  const trackColor = meterTrackColor(colors);
  const columns: readonly { kind: "cpu" | "mem"; percent: number | null; severity: HostMetricSeverity }[] = [
    { kind: "cpu", percent: meter.cpuPercent, severity: meter.cpuSeverity },
    { kind: "mem", percent: meter.memPercent, severity: meter.memSeverity },
  ];
  return (
    <View testID={`host-resource-bars-${meter.serverId}`} style={{ flexDirection: "row", alignItems: "flex-end", gap: BAR_COLUMN_GAP, height: BAR_COLUMN_HEIGHT, flexShrink: 0 }}>
      {columns.map((column) => {
        const fillHeight: `${number}%` = column.percent === null ? "0%" : `${column.percent}%`;
        const showFill = column.percent !== null && column.percent > 0;
        return (
          <View
            key={column.kind}
            testID={`host-resource-meter-${column.kind}-track-${meter.serverId}`}
            style={{
              width: BAR_COLUMN_WIDTH,
              height: BAR_COLUMN_HEIGHT,
              borderRadius: BAR_COLUMN_RADIUS,
              backgroundColor: trackColor,
              overflow: "hidden",
              position: "relative",
            }}
          >
            {showFill ? (
              <View
                testID={`host-resource-meter-${column.kind}-fill-${meter.serverId}`}
                style={{
                  position: "absolute",
                  left: 0,
                  right: 0,
                  bottom: 0,
                  height: fillHeight,
                  borderRadius: BAR_COLUMN_RADIUS,
                  backgroundColor: meterMetricColor(colors, column.kind, column.severity),
                }}
              />
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

/**
 * Pure RN View ring arc: a circular track plus up-to-two rotated clipped half
 * rings. Angles are clockwise from 12 o'clock:
 *   θ ≤ 180°: the right semicircle is rotated -(180°-θ) and clipped to the right half;
 *   θ > 180°: a full right semicircle + left semicircle rotated -(360°-θ) clipped left;
 *   round caps are stroke-sized circles at 12 o'clock and at θ.
 * No SVG/DOM/CSS-only trick is required: this renders identically on RN and RNW.
 */
function RingArc({
  sid,
  kind,
  diameter,
  stroke,
  percent,
  color,
  trackColor,
}: {
  sid: string;
  kind: "cpu" | "mem";
  diameter: number;
  stroke: number;
  percent: number | null;
  color: string;
  trackColor: string;
}) {
  const radius = (diameter - stroke) / 2;
  const center = diameter / 2;
  const ringStyle = { position: "absolute" as const, width: diameter, height: diameter, borderRadius: center, borderWidth: stroke, borderStyle: "solid" as const, borderColor: color };
  const theta = percent === null ? 0 : Math.min(360, Math.max(0, percent * 3.6));
  const partial = percent !== null && theta > 0 && theta < 360;
  const rightDeg = partial ? Math.min(theta, 180) : 0;
  const leftDeg = partial ? Math.max(0, theta - 180) : 0;
  const cap = (angleDeg: number, suffix: "start" | "end") => {
    const angle = (angleDeg * Math.PI) / 180;
    const x = center + radius * Math.sin(angle) - stroke / 2;
    const y = center - radius * Math.cos(angle) - stroke / 2;
    return (
      <View
        key={suffix}
        testID={`host-resource-ring-${kind}-cap-${suffix}-${sid}`}
        style={{
          position: "absolute",
          left: x,
          top: y,
          width: stroke,
          height: stroke,
          borderRadius: stroke / 2,
          backgroundColor: color,
        }}
      />
    );
  };
  return (
    <View
      testID={`host-resource-ring-${kind}-${sid}`}
      style={{ position: "relative", width: diameter, height: diameter, flexShrink: 0 }}
    >
      <View
        testID={`host-resource-ring-${kind}-track-${sid}`}
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: diameter,
          height: diameter,
          borderRadius: center,
          borderWidth: stroke,
          borderStyle: "solid",
          borderColor: trackColor,
        }}
      />
      {percent !== null && theta >= 360 ? (
        <View testID={`host-resource-ring-${kind}-full-${sid}`} style={ringStyle} />
      ) : null}
      {partial && rightDeg > 0 ? (
        <View
          testID={`host-resource-ring-${kind}-right-clip-${sid}`}
          style={{ position: "absolute", left: center, top: 0, width: center, height: diameter, overflow: "hidden" }}
        >
          <View
            testID={`host-resource-ring-${kind}-right-rot-${sid}`}
            style={{
              position: "absolute",
              left: -center,
              top: 0,
              width: diameter,
              height: diameter,
              transform: [{ rotate: `${-(180 - rightDeg)}deg` }],
            }}
          >
            <View style={{ position: "absolute", left: center, top: 0, width: center, height: diameter, overflow: "hidden" }}>
              <View testID={`host-resource-ring-${kind}-right-arc-${sid}`} style={[ringStyle, { left: -center }]} />
            </View>
          </View>
        </View>
      ) : null}
      {partial && leftDeg > 0 ? (
        <View
          testID={`host-resource-ring-${kind}-left-clip-${sid}`}
          style={{ position: "absolute", left: 0, top: 0, width: center, height: diameter, overflow: "hidden" }}
        >
          <View
            testID={`host-resource-ring-${kind}-left-rot-${sid}`}
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: diameter,
              height: diameter,
              transform: [{ rotate: `${-(180 - leftDeg)}deg` }],
            }}
          >
            <View style={{ position: "absolute", left: 0, top: 0, width: center, height: diameter, overflow: "hidden" }}>
              <View testID={`host-resource-ring-${kind}-left-arc-${sid}`} style={ringStyle} />
            </View>
          </View>
        </View>
      ) : null}
      {partial ? cap(0, "start") : null}
      {partial ? cap(theta, "end") : null}
    </View>
  );
}

function ConcentricRings({ meter, colors }: { meter: ResourceMeterModel; colors: ThemeColors }) {
  const trackColor = meterTrackColor(colors);
  const outerInset = (RING_OUTER_DIAMETER - RING_INNER_DIAMETER) / 2;
  return (
    <View
      testID={`host-resource-rings-${meter.serverId}`}
      style={{ position: "relative", width: RING_OUTER_DIAMETER, height: RING_OUTER_DIAMETER, flexShrink: 0 }}
    >
      <RingArc
        sid={meter.serverId}
        kind="cpu"
        diameter={RING_OUTER_DIAMETER}
        stroke={RING_STROKE_WIDTH}
        percent={meter.cpuPercent}
        color={meterMetricColor(colors, "cpu", meter.cpuSeverity)}
        trackColor={trackColor}
      />
      <View style={{ position: "absolute", left: outerInset, top: outerInset, width: RING_INNER_DIAMETER, height: RING_INNER_DIAMETER }}>
        <RingArc
          sid={meter.serverId}
          kind="mem"
          diameter={RING_INNER_DIAMETER}
          stroke={RING_STROKE_WIDTH}
          percent={meter.memPercent}
          color={meterMetricColor(colors, "mem", meter.memSeverity)}
          trackColor={trackColor}
        />
      </View>
    </View>
  );
}

function ResourceMeterItem({ meter, colors, styleVariant }: { meter: ResourceMeterModel; colors: ThemeColors; styleVariant: MobileResourceBarStyle }) {
  return (
    <View
      testID={`host-resource-chip-${meter.serverId}`}
      style={{
        flexGrow: 1,
        flexShrink: 1,
        flexBasis: 0,
        minWidth: 0,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: METER_INTERNAL_GAP,
      }}
    >
      <Text
        testID={`host-resource-chip-name-${meter.serverId}`}
        numberOfLines={1}
        style={{
          flexShrink: 0,
          fontSize: METER_ALIAS_FONT_SIZE,
          lineHeight: 18,
          fontWeight: "400",
          color: meterAliasColor(colors, meter.peakSeverity),
        }}
      >
        {meter.shortName}
      </Text>
      {styleVariant === "rings"
        ? <ConcentricRings meter={meter} colors={colors} />
        : <DualColumnBars meter={meter} colors={colors} />}
      <MeterValues meter={meter} colors={colors} />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Drawer: one full-width balanced card (50/50 CPU | memory columns)
// ---------------------------------------------------------------------------
interface HostBadgeModel {
  readonly text: string;
  readonly textColor: string;
  readonly backgroundColor: string;
}

function resolveHostBadge(
  colors: ThemeColors,
  snapshot: HostResourceSample["snapshot"],
  schedulerHost: OrchestratorHostView | undefined,
): HostBadgeModel | null {
  if (schedulerHost) {
    return Object.freeze({
      text: schedulerHost.statusText,
      textColor: orchestratorToneColor(colors, schedulerHost.statusTone),
      backgroundColor: toneBackground(colors, schedulerHost.statusTone),
    });
  }
  // Degraded (old CHO): only meaningful facts earn a badge; never verbose 容器限额：否.
  if (snapshot.containerCapped) {
    return Object.freeze({ text: "容器限额", textColor: colors.foregroundMuted, backgroundColor: colors.surface2 });
  }
  return null;
}

function MetricColumn({
  kind,
  sid,
  percent,
  subText,
  colors,
}: {
  kind: "cpu" | "mem";
  sid: string;
  percent: number | null;
  subText: string;
  colors: ThemeColors;
}) {
  const severity = metricSeverity(percent);
  const fillColor = percent === null ? colors.foregroundMuted : metricColor(colors, severity);
  const fillWidth: `${number}%` = percent === null ? "0%" : `${percent}%`;
  const prefix = kind === "cpu" ? "cpu" : "mem";
  return (
    <View testID={`host-resource-${prefix}-col-${sid}`} style={{ flex: 1, minWidth: 0, gap: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" }}>
        <Text style={{ fontSize: 11, lineHeight: 15, color: colors.foregroundMuted }}>{kind === "cpu" ? "CPU" : "内存"}</Text>
        <Text
          testID={`host-resource-${prefix}-percent-${sid}`}
          style={{
            fontSize: 12.5,
            lineHeight: 17,
            fontWeight: "600",
            fontVariant: ["tabular-nums"],
            color: metricColor(colors, severity),
          }}
        >
          {formatHostMetricPercent(percent)}
        </Text>
      </View>
      <View
        testID={`host-resource-${prefix}-bar-${sid}`}
        style={{ height: 4, borderRadius: 999, backgroundColor: colors.surface2, overflow: "hidden" }}
      >
        <View
          testID={`host-resource-${prefix}-fill-${sid}`}
          style={{ width: fillWidth, height: 4, borderRadius: 999, backgroundColor: fillColor }}
        />
      </View>
      <Text
        testID={`host-resource-${prefix}-sub-${sid}`}
        numberOfLines={1}
        ellipsizeMode="tail"
        style={{ fontSize: 10.5, lineHeight: 15, color: colors.foregroundMuted }}
      >
        {subText}
      </Text>
    </View>
  );
}

function ResourceHostCard({
  sample,
  schedulerHost,
  colors,
}: {
  sample: HostResourceSample;
  schedulerHost: OrchestratorHostView | undefined;
  colors: ThemeColors;
}) {
  const { snapshot } = sample;
  const badge = resolveHostBadge(colors, snapshot, schedulerHost);
  const cpuPercent = readyCpuPercent(snapshot);
  const memPercent = readyMemPercent(snapshot);
  const dotColor = schedulerHost
    ? orchestratorToneColor(colors, schedulerHost.statusTone)
    : degradedDotColor(colors, snapshot, snapshot.containerCapped);
  // Container cap is surfaced once: as the neutral badge when degraded, or as a
  // small suffix only if no status badge could be produced. Never a separate row.
  const memSubText = `${formatHostMemCardUsage(snapshot)}${snapshot.containerCapped && badge === null ? " · 容器限额" : ""}`;
  return (
    <View
      testID={`host-resource-detail-${sample.serverId}`}
      style={{
        backgroundColor: colors.surface0,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 12,
        paddingHorizontal: 12,
        paddingVertical: 10,
        gap: 8,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, minWidth: 0 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 }}>
          <View
            testID={`host-resource-dot-${sample.serverId}`}
            style={{ width: 7, height: 7, borderRadius: 999, backgroundColor: dotColor, flexShrink: 0 }}
          />
          <Text
            testID={`host-resource-detail-name-${sample.serverId}`}
            numberOfLines={1}
            ellipsizeMode="tail"
            style={{ flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.foreground }}
          >
            {sample.label}
          </Text>
        </View>
        {badge ? (
          <View
            testID={`host-resource-status-badge-${sample.serverId}`}
            style={{
              flexShrink: 0,
              maxWidth: "64%",
              paddingHorizontal: 8,
              paddingVertical: 2,
              borderRadius: 999,
              backgroundColor: badge.backgroundColor,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={{ fontSize: 11, lineHeight: 15, fontWeight: "500", color: badge.textColor }}
            >
              {badge.text}
            </Text>
          </View>
        ) : null}
      </View>
      <View testID={`host-resource-cols-${sample.serverId}`} style={{ flexDirection: "row", gap: 12 }}>
        <MetricColumn kind="cpu" sid={sample.serverId} percent={cpuPercent} subText={formatHostCpuCardUsage(snapshot)} colors={colors} />
        <MetricColumn kind="mem" sid={sample.serverId} percent={memPercent} subText={memSubText} colors={colors} />
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Detail drawer: full-width scheduler overview + waiting strip + cards + footer
// ---------------------------------------------------------------------------
interface ResourceDetailDrawerProps {
  readonly samples: readonly HostResourceSample[];
  readonly theme: MobileHostResourceBarTheme;
  readonly intervalSec: HostResourceRefreshSec;
  readonly loading: boolean;
  readonly orchestratorView: OrchestratorView | null;
  readonly controlPending: boolean;
  readonly controlError: string | null;
  readonly onSelectInterval: (sec: HostResourceRefreshSec) => void;
  readonly onRefresh: () => void;
  readonly onTogglePaused: () => void;
  readonly onCancelDoorbell: (controllerAgentId: string, waitKey: string) => void;
  readonly onClose: () => void;
}

function DoorbellRow({
  doorbell,
  colors,
  pending,
  onCancel,
}: {
  doorbell: OrchestratorDoorbellView;
  colors: ThemeColors;
  pending: boolean;
  onCancel: (controllerAgentId: string, waitKey: string) => void;
}) {
  const title = doorbell.label || doorbell.waitKey;
  return (
    <View
      testID={`host-resource-doorbell-${doorbell.waitKey}`}
      style={{
        backgroundColor: colors.surface0,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 10,
        paddingHorizontal: 10,
        paddingVertical: 8,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 8,
      }}
    >
      <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, gap: 2 }}>
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={{ fontSize: 12, lineHeight: 16, fontWeight: "600", color: colors.foreground }}
        >
          {title}
        </Text>
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={{ fontSize: 11, lineHeight: 15, color: colors.foregroundMuted }}
        >
          {doorbell.filterSummary}
        </Text>
      </View>
      <Pressable
        testID={`host-resource-doorbell-cancel-${doorbell.waitKey}`}
        accessibilityRole="button"
        accessibilityLabel={`取消等待 ${title}`}
        disabled={pending}
        accessibilityState={{ disabled: pending }}
        hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
        onPress={() => {
          if (pending) return;
          onCancel(doorbell.controllerAgentId, doorbell.waitKey);
        }}
        style={{
          flexShrink: 0,
          height: 24,
          paddingHorizontal: 9,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface1,
          alignItems: "center",
          justifyContent: "center",
          opacity: pending ? 0.6 : 1,
        }}
      >
        <Text style={{ fontSize: 11, lineHeight: 15, color: colors.foregroundMuted }}>取消</Text>
      </Pressable>
    </View>
  );
}

function ResourceDetailDrawer({
  samples,
  theme,
  intervalSec,
  loading,
  orchestratorView,
  controlPending,
  controlError,
  onSelectInterval,
  onRefresh,
  onTogglePaused,
  onCancelDoorbell,
  onClose,
}: ResourceDetailDrawerProps) {
  const colors = theme.colors;
  const view = orchestratorView;
  const paused = view?.doorbellPaused === true;
  const pauseLabel = paused ? "恢复唤醒" : "暂停唤醒";
  const schedulerHosts = useMemo(() => {
    const map = new Map<string, OrchestratorHostView>();
    for (const host of view?.hosts ?? []) map.set(host.serverId, host);
    return map;
  }, [view]);
  const doorbells = view?.doorbells ?? [];
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose}>
      <View
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: "rgba(15, 23, 42, 0.42)",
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
            maxHeight: "88%",
            zIndex: 1,
            backgroundColor: colors.surface1,
            borderTopLeftRadius: 20,
            borderTopRightRadius: 20,
            borderTopWidth: 1,
            borderTopColor: colors.border,
            paddingHorizontal: 14,
            paddingTop: 10,
            paddingBottom: 20,
            gap: 10,
          }}
        >
          <View
            testID="host-resource-grabber"
            style={{ alignSelf: "center", width: 36, height: 4, borderRadius: 999, backgroundColor: colors.border, marginBottom: 2 }}
          />
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <Text
              testID="host-resource-drawer-title"
              style={{ flexGrow: 1, flexShrink: 1, minWidth: 0, fontSize: 15, lineHeight: 20, fontWeight: "700", color: colors.foreground }}
            >
              {view ? "主机资源与调度" : "主机资源详情"}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 0 }}>
              {view ? (
                <Pressable
                  testID="host-resource-pause-toggle"
                  accessibilityRole="button"
                  accessibilityLabel={pauseLabel}
                  disabled={controlPending}
                  accessibilityState={{ disabled: controlPending }}
                  hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
                  onPress={() => {
                    if (controlPending) return;
                    onTogglePaused();
                  }}
                  style={{
                    height: 28,
                    paddingHorizontal: 10,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: colors.surface0,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 5,
                    opacity: controlPending ? 0.6 : 1,
                  }}
                >
                  <Icon name={paused ? "Play" : "Pause"} size={14} color={colors.foreground} />
                  <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "500", color: colors.foreground }}>{pauseLabel}</Text>
                </Pressable>
              ) : null}
              <Pressable
                testID="host-resource-close"
                accessibilityRole="button"
                accessibilityLabel="关闭"
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                onPress={onClose}
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 999,
                  backgroundColor: colors.surface2,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text style={{ fontSize: 14, lineHeight: 18, fontWeight: "600", color: colors.foregroundMuted }}>✕</Text>
              </Pressable>
            </View>
          </View>

          <ScrollView
            testID="host-resource-drawer-scroll"
            style={{ flexGrow: 0, flexShrink: 1 }}
            contentContainerStyle={{ gap: 10 }}
          >
            {view ? (
              <View
                testID="host-resource-scheduler-banner"
                style={{ backgroundColor: colors.surface2, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 }}
              >
                <Text
                  testID="host-resource-scheduler-summary"
                  style={{ fontSize: 12, lineHeight: 17, fontWeight: "600", color: colors.foreground }}
                >
                  {view.summaryLine}
                </Text>
              </View>
            ) : null}
            {view && doorbells.length > 0 ? (
              <View testID="host-resource-doorbells" style={{ gap: 6 }}>
                {doorbells.map((doorbell) => (
                  <DoorbellRow
                    key={`${doorbell.controllerAgentId}\u0000${doorbell.waitKey}`}
                    doorbell={doorbell}
                    colors={colors}
                    pending={controlPending}
                    onCancel={onCancelDoorbell}
                  />
                ))}
              </View>
            ) : null}
            {controlError ? (
              <Text
                testID="host-resource-control-error"
                accessibilityRole="alert"
                style={{ fontSize: 11.5, lineHeight: 16, color: softDangerColor(colors), paddingHorizontal: 2 }}
              >
                {controlError}
              </Text>
            ) : null}
            <View testID="host-resource-cards" style={{ gap: 8 }}>
              {samples.map((sample) => (
                <ResourceHostCard
                  key={sample.serverId}
                  sample={sample}
                  schedulerHost={schedulerHosts.get(sample.serverId)}
                  colors={colors}
                />
              ))}
            </View>
          </ScrollView>

          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              paddingTop: 2,
            }}
          >
            <View
              testID="host-resource-interval-group"
              style={{
                flex: 1,
                minWidth: 0,
                flexDirection: "row",
                backgroundColor: colors.surface2,
                borderRadius: 8,
                padding: 2,
              }}
            >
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
                      flex: 1,
                      height: 30,
                      borderRadius: 6,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: selected ? colors.surface0 : "transparent",
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        lineHeight: 16,
                        fontWeight: selected ? "600" : "500",
                        color: selected ? colors.foreground : colors.foregroundMuted,
                      }}
                    >
                      {`${sec}s`}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Pressable
              testID="host-resource-refresh"
              accessibilityRole="button"
              accessibilityLabel="手动刷新"
              onPress={onRefresh}
              style={{
                flexShrink: 0,
                height: 34,
                paddingHorizontal: 14,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface0,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: 12.5, lineHeight: 17, fontWeight: "600", color: colors.foreground }}>
                {loading ? "刷新中…" : "手动刷新"}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Mobile host resource bar
// ---------------------------------------------------------------------------
export function MobileHostResourceBar({ hosts, theme, layout, styleVariant = "bars" }: MobileHostResourceBarProps) {
  const resolvedStyle: MobileResourceBarStyle = styleVariant === "rings" ? "rings" : "bars";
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
    results: [],
    samples: [],
    loading: false,
    lastUpdatedAt: null,
    orchestratorView: null,
    orchestratorControllerServerId: null,
    controlPending: false,
    controlError: null,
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
  const meters = useMemo<ResourceMeterModel[]>(
    () => samples.map((sample, index) => {
      const cpuPercent = readyCpuPercent(sample.snapshot);
      const memPercent = readyMemPercent(sample.snapshot);
      return {
        serverId: sample.serverId,
        shortName: shortNames[index] ?? "?",
        cpuPercent,
        memPercent,
        cpuText: formatMeterValue(cpuPercent),
        memText: formatMeterValue(memPercent),
        cpuSeverity: metricSeverity(cpuPercent),
        memSeverity: metricSeverity(memPercent),
        peakSeverity: hostResourceSeverity(sample.snapshot),
      };
    }),
    [samples, shortNames],
  );
  // Budget the single graphical row against the measured 16px-inset width.
  // Each visible host estimates alias + internal gaps + graphic + value column;
  // 5+ hosts (or squeeze) fold the tail into one compact +K badge.
  const summaryPlan = useMemo(() => {
    const graphicWidth = resolvedStyle === "rings" ? RING_OUTER_DIAMETER : BAR_COLUMN_WIDTH * 2 + BAR_COLUMN_GAP;
    const chipWidths = meters.map((meter) =>
      measureHostResourceSummaryTextWidth(meter.shortName, METER_ALIAS_FONT_SIZE, METER_ALIAS_FONT_WEIGHT)
      + METER_INTERNAL_GAP * 2
      + graphicWidth
      + Math.max(METER_VALUE_MIN_WIDTH, measureHostResourceSummaryTextWidth("00", METER_VALUE_FONT_SIZE, METER_VALUE_FONT_WEIGHT))
      + 0.8,
    );
    const fallbackWidth = viewportWidth !== null && Number.isFinite(viewportWidth) && viewportWidth > 0
      ? Math.max(0, viewportWidth - 32)
      : 0;
    const availableWidth = measuredSummaryWidth ?? fallbackWidth;
    return planHostResourceSummaryChips({
      availableWidth,
      chipWidths,
      gap: METER_ITEM_GAP,
      badgeWidth: (hiddenCount) => measureHostResourceSummaryTextWidth(`+${hiddenCount}`, 10, 600) + HOST_RESOURCE_SUMMARY_BADGE_PADDING + 0.8,
    });
  }, [meters, measuredSummaryWidth, resolvedStyle, viewportWidth]);

  const openDrawer = useCallback(() => setDrawerOpen(true), []);
  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
    monitorRef.current?.clearControlError();
  }, []);
  const selectInterval = useCallback((sec: HostResourceRefreshSec) => {
    setPrefs((previous) => writeHostResourcePreferences({ intervalSec: sec }));
  }, []);
  const manualRefresh = useCallback(() => {
    void monitorRef.current?.refresh();
  }, []);
  const toggleSchedulerPaused = useCallback(() => {
    const monitor = monitorRef.current;
    if (!monitor) return;
    const current = monitor.getState();
    if (current.orchestratorView === null || current.controlPending) return;
    void monitor.controlScheduler({ action: "set_paused", paused: !current.orchestratorView.doorbellPaused });
  }, []);
  const cancelDoorbell = useCallback((controllerAgentId: string, waitKey: string) => {
    const monitor = monitorRef.current;
    if (!monitor || monitor.getState().controlPending) return;
    void monitor.controlScheduler({ action: "cancel_doorbell", controllerAgentId, waitKey });
  }, []);

  if (!mobile || samples.length === 0) return null;
  const colors = theme.colors;
  return (
    <View
      testID="host-resource-bar"
      style={{ backgroundColor: colors.surface2, borderBottomWidth: 1, borderBottomColor: colors.border }}
    >
      <Pressable
        testID="host-resource-summary"
        accessibilityRole="button"
        accessibilityLabel="主机资源用量，点击查看详情"
        hitSlop={{ top: 4, bottom: 4, left: 0, right: 0 }}
        onPress={openDrawer}
        style={{
          minHeight: 36,
          paddingHorizontal: 16,
          paddingVertical: 6,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <View
          testID="host-resource-summary-row"
          onLayout={handleSummaryLayout}
          style={{ width: "100%", minWidth: 0, flexDirection: "row", alignItems: "center", gap: METER_ITEM_GAP }}
        >
          {meters.slice(0, summaryPlan.visibleCount).map((meter) => (
            <ResourceMeterItem key={meter.serverId} meter={meter} colors={colors} styleVariant={resolvedStyle} />
          ))}
          {summaryPlan.showBadge ? (
            <View
              testID="host-resource-overflow-badge"
              style={{
                height: 18,
                paddingHorizontal: HOST_RESOURCE_SUMMARY_BADGE_PADDING / 2,
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: 999,
                backgroundColor: colors.surface1,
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
      {drawerOpen ? (
        <ResourceDetailDrawer
          samples={samples}
          theme={theme}
          intervalSec={prefs.intervalSec ?? DEFAULT_HOST_RESOURCE_REFRESH_SEC}
          loading={monitorState.loading}
          orchestratorView={monitorState.orchestratorView}
          controlPending={monitorState.controlPending}
          controlError={monitorState.controlError}
          onSelectInterval={selectInterval}
          onRefresh={manualRefresh}
          onTogglePaused={toggleSchedulerPaused}
          onCancelDoorbell={cancelDoorbell}
          onClose={closeDrawer}
        />
      ) : null}
    </View>
  );
}
