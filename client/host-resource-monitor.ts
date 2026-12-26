/**
 * R149 — pure, zero-dependency client model for the mobile integrated
 * multi-host resource bar (Style A). No React, React Native, DOM or Node
 * imports: safe for the client bundle, native mobile and plain node --test.
 *
 * Data path: Paseo 0.22.4's public plugin client API (`getPaseoClient(serverId)`
 * → `PaseoApi`) exposes domain actions only and no generic cross-plugin RPC.
 * cross-host-orchestrator therefore publishes one read-only executor per
 * connected host in its shared Symbol.for pool (the same global-pool pattern
 * RWS uses for its own cross-host removal/rename RPCs); each executor calls
 * CHO's public RPC `cross-host-orchestrator.get-host-resources` with `{}`
 * against its own host daemon. RWS borrows only online hosts' executors,
 * validates the strict snapshot locally and degrades every host silently and
 * independently (not installed / error / invalid / timeout).
 *
 * Polling: recursive-free single interval, first sample immediately on
 * activation, default 10s, optional 5/10/15/30s, only while the component is
 * mounted, mobile-eligible and the page/app is visible. Hiding/unmounting
 * clears timers and aborts the current generation so late responses can never
 * publish. Preferences live strictly in module memory — zero disk/log writes.
 */

export const HOST_RESOURCES_RPC_NAME = "cross-host-orchestrator.get-host-resources";
export const HOST_RESOURCES_POOL_KEY: symbol = Symbol.for(
  "paseo.plugin.cross-host-orchestrator.host-resources-pool.v1",
);
export const HOST_RESOURCE_REFRESH_OPTIONS_SEC = Object.freeze([5, 10, 15, 30] as const);
export type HostResourceRefreshSec = (typeof HOST_RESOURCE_REFRESH_OPTIONS_SEC)[number];
export const DEFAULT_HOST_RESOURCE_REFRESH_SEC: HostResourceRefreshSec = 10;
export const DEFAULT_HOST_RESOURCE_TIMEOUT_MS = 4000;
export const HOST_RESOURCE_WARNING_THRESHOLD = 65;
export const HOST_RESOURCE_DANGER_THRESHOLD = 85;
/** Wide PC desktops (1280/1920) never render this bar; narrow viewports ≤640 are mobile-compact. */
export const MOBILE_RESOURCE_BAR_MAX_VIEWPORT_WIDTH = 640;

export type HostResourceCapacityState = "open" | "cruise" | "full" | "paused" | "controller" | "unknown";

/** Strict read-only output of `cross-host-orchestrator.get-host-resources`. */
export interface HostResourceSnapshot {
  readonly serverId: string;
  readonly hostname: string;
  readonly platform: string;
  readonly cpuCores: number;
  readonly cpuUsageRatio: number | null;
  readonly cpuUsedCores: number | null;
  readonly cpuPercent: number | null;
  readonly cpuReady: boolean;
  readonly totalMemMB: number;
  readonly availMemMB: number;
  readonly usedMemMB: number;
  readonly memUsageRatio: number;
  readonly memPercent: number;
  readonly containerCapped: boolean;
  readonly capacityState: HostResourceCapacityState;
  readonly sampledAt: number;
}

export interface HostResourceHost {
  readonly serverId: string;
  readonly label: string;
  readonly status: string;
}

export type HostResourceHostStatus = "ready" | "unavailable" | "invalid" | "timeout" | "error";

export interface HostResourceHostResult {
  readonly serverId: string;
  readonly label: string;
  readonly status: HostResourceHostStatus;
  readonly snapshot?: HostResourceSnapshot;
}

export interface HostResourceSample {
  readonly serverId: string;
  readonly label: string;
  readonly snapshot: HostResourceSnapshot;
}

export interface HostResourceMonitorState {
  readonly results: readonly HostResourceHostResult[];
  readonly samples: readonly HostResourceSample[];
  readonly loading: boolean;
  readonly lastUpdatedAt: number | null;
}

export interface HostResourceExecutor {
  readonly serverId: string;
  readonly invoke: () => unknown;
}

export interface HostResourceMonitorScheduler {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(callback: () => void, delayMs: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface HostResourceMonitorOptions {
  readonly hosts?: readonly HostResourceHost[];
  readonly intervalSec?: number;
  readonly active?: boolean;
  readonly root?: object;
  readonly timeoutMs?: number;
  readonly scheduler?: Partial<HostResourceMonitorScheduler>;
  readonly now?: () => number;
  readonly onChange?: (state: HostResourceMonitorState) => void;
}

// ---------------------------------------------------------------------------
// Optional guarded Proxy detection (zero static Node imports)
// ---------------------------------------------------------------------------
function isProxyValue(value: unknown): boolean {
  const runtime = (globalThis as {
    process?: { getBuiltinModule?: (id: string) => unknown };
  }).process;
  if (!runtime || typeof runtime.getBuiltinModule !== "function") return false;
  try {
    const util = runtime.getBuiltinModule("node:util") as {
      types?: { isProxy?: (candidate: unknown) => boolean };
    } | undefined;
    return typeof util?.types?.isProxy === "function" && util.types.isProxy(value);
  } catch {
    return false;
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isIntInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function isFiniteInRange(value: unknown, min: number, max: number): value is number {
  return isFiniteNumber(value) && value >= min && value <= max;
}

const SNAPSHOT_KEYS: ReadonlySet<string> = new Set([
  "serverId", "hostname", "platform", "cpuCores", "cpuUsageRatio", "cpuUsedCores", "cpuPercent", "cpuReady",
  "totalMemMB", "availMemMB", "usedMemMB", "memUsageRatio", "memPercent", "containerCapped", "capacityState", "sampledAt",
]);
const CAPACITY_STATES: ReadonlySet<string> = new Set(["open", "cruise", "full", "paused", "controller", "unknown"]);

function boundedTrimmedString(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length >= min && trimmed.length <= max ? trimmed : null;
}

/**
 * Strict local validation of one CHO snapshot. Missing/unknown fields, wrong
 * types, out-of-range numbers, a foreign serverId or any Proxy fail closed to
 * null so a malformed host is simply omitted from the bar.
 */
export function parseHostResourceSnapshot(raw: unknown, expectedServerId?: string): HostResourceSnapshot | null {
  try {
    if (isProxyValue(raw)) return null;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
    const input = raw as Record<string, unknown>;
    for (const key in input) {
      if (!SNAPSHOT_KEYS.has(key)) return null;
    }
    const serverId = boundedTrimmedString(input.serverId, 1, 200);
    if (serverId === null) return null;
    if (expectedServerId !== undefined && serverId !== expectedServerId) return null;
    const hostname = boundedTrimmedString(input.hostname, 1, 255);
    if (hostname === null) return null;
    const platform = boundedTrimmedString(input.platform, 1, 32);
    if (platform === null) return null;
    const cpuCores = input.cpuCores;
    if (!isFiniteInRange(cpuCores, 0.1, 4096)) return null;
    const cpuUsageRatio = input.cpuUsageRatio;
    if (cpuUsageRatio !== null && !isFiniteInRange(cpuUsageRatio, 0, 1)) return null;
    const cpuUsedCores = input.cpuUsedCores;
    if (cpuUsedCores !== null && !isFiniteInRange(cpuUsedCores, 0, 4096)) return null;
    const cpuPercent = input.cpuPercent;
    if (cpuPercent !== null && !isIntInRange(cpuPercent, 0, 100)) return null;
    const cpuReady = input.cpuReady;
    if (typeof cpuReady !== "boolean") return null;
    const totalMemMB = input.totalMemMB;
    if (!isFiniteInRange(totalMemMB, 0, 1_000_000_000)) return null;
    const availMemMB = input.availMemMB;
    if (!isFiniteInRange(availMemMB, 0, 1_000_000_000)) return null;
    const usedMemMB = input.usedMemMB;
    if (!isFiniteInRange(usedMemMB, 0, 1_000_000_000)) return null;
    const memUsageRatio = input.memUsageRatio;
    if (!isFiniteInRange(memUsageRatio, 0, 1)) return null;
    const memPercent = input.memPercent;
    if (!isIntInRange(memPercent, 0, 100)) return null;
    const containerCapped = input.containerCapped;
    if (typeof containerCapped !== "boolean") return null;
    const capacityState = input.capacityState;
    if (typeof capacityState !== "string" || !CAPACITY_STATES.has(capacityState)) return null;
    const sampledAt = input.sampledAt;
    if (!isFiniteNumber(sampledAt) || sampledAt < 0) return null;
    return Object.freeze({
      serverId,
      hostname,
      platform,
      cpuCores,
      cpuUsageRatio,
      cpuUsedCores,
      cpuPercent,
      cpuReady,
      totalMemMB,
      availMemMB,
      usedMemMB,
      memUsageRatio,
      memPercent,
      containerCapped,
      capacityState: capacityState as HostResourceCapacityState,
      sampledAt,
    });
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Read-only discovery of CHO's shared executor pool
// ---------------------------------------------------------------------------
function poolEntries(pool: unknown): readonly unknown[] | null {
  try {
    if (!pool || typeof pool !== "object") return null;
    if (isProxyValue(pool)) return null;
    const entries = (pool as { entries?: unknown }).entries;
    if (typeof entries !== "function") return null;
    return Array.from((pool as Map<unknown, unknown>).entries());
  } catch {
    return null;
  }
}

/**
 * Immutable executor snapshots from CHO's shared pool, newest registration
 * first (LIFO for duplicate serverIds). Never mutates the pool; unbound or
 * malformed entries are ignored. Empty when CHO is not installed/ready.
 */
export function readHostResourceExecutors(
  root: Record<PropertyKey, unknown> = globalThis as unknown as Record<PropertyKey, unknown>,
): readonly HostResourceExecutor[] {
  let pool: unknown;
  try {
    pool = root[HOST_RESOURCES_POOL_KEY];
  } catch {
    return [];
  }
  const pairs = poolEntries(pool);
  if (!pairs) return [];
  const seen = new Set<string>();
  const result: HostResourceExecutor[] = [];
  for (let index = pairs.length - 1; index >= 0; index -= 1) {
    const pair = pairs[index];
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const entry = pair[1] as { serverId?: unknown; invoke?: unknown } | null | undefined;
    if (!entry || typeof entry !== "object") continue;
    if (typeof entry.serverId !== "string") continue;
    const serverId = entry.serverId.trim();
    if (!serverId || seen.has(serverId)) continue;
    if (typeof entry.invoke !== "function") continue;
    seen.add(serverId);
    result.push(Object.freeze({ serverId, invoke: entry.invoke as () => unknown }));
  }
  return Object.freeze(result);
}

// ---------------------------------------------------------------------------
// Style A formatting / colors / aliases
// ---------------------------------------------------------------------------
export type HostMetricSeverity = "unavailable" | "normal" | "warning" | "danger";

export function clampPercentValue(value: unknown): number | null {
  if (!isFiniteNumber(value)) return null;
  return Math.min(100, Math.max(0, Math.round(value)));
}

/** Visible value: honest `--` when not ready/null, otherwise rounded integer. */
export function formatResourcePercent(value: number | null | undefined): string {
  const clamped = clampPercentValue(value);
  return clamped === null ? "--" : String(clamped);
}

export function formatCpuMemPair(cpuPercent: number | null | undefined, memPercent: number | null | undefined): string {
  return `${formatResourcePercent(cpuPercent)}/${formatResourcePercent(memPercent)}`;
}

export function metricSeverity(percent: number | null | undefined): HostMetricSeverity {
  const clamped = clampPercentValue(percent);
  if (clamped === null) return "unavailable";
  if (clamped >= HOST_RESOURCE_DANGER_THRESHOLD) return "danger";
  if (clamped >= HOST_RESOURCE_WARNING_THRESHOLD) return "warning";
  return "normal";
}

/** CPU is only displayed when the daemon says ready AND carries a real numeric percent. */
export function readyCpuPercent(snapshot: { cpuReady?: boolean; cpuPercent?: number | null } | null | undefined): number | null {
  if (!snapshot || snapshot.cpuReady !== true) return null;
  return clampPercentValue(snapshot.cpuPercent);
}

export function readyMemPercent(snapshot: { memPercent?: number | null } | null | undefined): number | null {
  if (!snapshot) return null;
  return clampPercentValue(snapshot.memPercent);
}

/** Severity of the host's CPU/memory peak from ready metrics only. */
export function hostResourceSeverity(snapshot: Pick<HostResourceSnapshot, "cpuReady" | "cpuPercent" | "memPercent">): HostMetricSeverity {
  const values = [readyCpuPercent(snapshot), readyMemPercent(snapshot)].filter((value): value is number => value !== null);
  if (values.length === 0) return "unavailable";
  return metricSeverity(Math.max(...values));
}

export interface HostResourceThemeColors {
  readonly statusSuccess: string;
  readonly statusWarning: string;
  readonly statusDanger?: string;
  readonly statusError?: string;
  readonly foregroundMuted?: string;
}

/** Host semantic colors: green statusSuccess / orange statusWarning / red statusError (or Paseo's statusDanger). */
export function hostResourceColor(colors: HostResourceThemeColors, severity: HostMetricSeverity): string {
  switch (severity) {
    case "normal":
      return colors.statusSuccess;
    case "warning":
      return colors.statusWarning;
    case "danger":
      return typeof colors.statusError === "string" && colors.statusError.length > 0
        ? colors.statusError
        : (colors.statusDanger ?? colors.statusWarning);
    default:
      return colors.foregroundMuted ?? colors.statusDanger ?? colors.statusWarning;
  }
}

export function formatCoresTotal(cores: number): string {
  if (!Number.isFinite(cores) || cores <= 0) return "--";
  return Math.abs(cores - Math.round(cores)) < 0.05 ? String(Math.round(cores)) : cores.toFixed(1).replace(/\.0$/, "");
}

export function formatMemoryTotalG(totalMemMB: number): string {
  if (!Number.isFinite(totalMemMB) || totalMemMB < 0) return "--";
  const gb = totalMemMB / 1024;
  return Math.abs(gb - Math.round(gb)) < 0.05 ? `${Math.round(gb)}G` : `${gb.toFixed(1)}G`;
}

export function formatCpuUsedTotal(
  snapshot: Pick<HostResourceSnapshot, "cpuCores" | "cpuUsedCores" | "cpuReady">,
): string {
  const used = typeof snapshot.cpuUsedCores === "number" && Number.isFinite(snapshot.cpuUsedCores)
    ? Math.max(0, snapshot.cpuUsedCores).toFixed(1)
    : "--";
  return `${used}/${formatCoresTotal(snapshot.cpuCores)}核`;
}

export function formatMemUsedTotal(snapshot: Pick<HostResourceSnapshot, "usedMemMB" | "totalMemMB">): string {
  const used = Number.isFinite(snapshot.usedMemMB) ? (Math.max(0, snapshot.usedMemMB) / 1024).toFixed(1) : "--";
  return `${used}/${formatMemoryTotalG(snapshot.totalMemMB)}`;
}

const SHORT_NAME_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/cage|笼/i, "笼"],
  [/笔记本|laptop|notebook|macbook|便携/i, "本"],
  [/家里|home|家/i, "家"],
  [/本机|local|主控|controller/i, "本"],
  [/公司|company|office|公/i, "公"],
];

function preferredShortName(label: string): string {
  const trimmed = String(label ?? "").trim();
  for (const [pattern, alias] of SHORT_NAME_RULES) {
    if (pattern.test(trimmed)) return alias;
  }
  const match = /[\p{L}\p{N}]/u.exec(trimmed);
  return match ? match[0].toUpperCase() : "?";
}

function shortNameCandidates(label: string): string[] {
  const trimmed = String(label ?? "").trim();
  const preferred = preferredShortName(trimmed);
  const candidates: string[] = [preferred];
  const push = (value: string) => {
    const trimmedValue = String(value ?? "").trim();
    if (trimmedValue.length > 0 && !candidates.includes(trimmedValue)) candidates.push(trimmedValue);
  };
  const segments = trimmed.split(/[\s\-_./·|:：()（）\[\]{}]+/u).filter((segment) => segment.length > 0);
  for (const segment of [...segments].reverse()) {
    const chars = [...segment];
    push(chars[0] ?? "");
    if (chars.length > 1) push(chars.slice(0, 2).join(""));
  }
  for (const segment of segments) {
    const chars = [...segment];
    if (chars.length > 1) push(chars.slice(0, 2).join(""));
  }
  const compact = segments.join("");
  for (let length = 2; length <= Math.min(4, compact.length); length += 1) push([...compact].slice(0, length).join(""));
  push([...trimmed].slice(0, 6).join(""));
  return candidates;
}

/**
 * Ultra-short one-line aliases: 公司-pc→公, 家-pc/家里-pc→家, 公司-笔记本→本,
 * cage/公司-pc-cage→笼; unknown hosts take their first 1-2 characters and
 * colliding prefixes escalate to a distinctive compact token (still 1-2 chars
 * for the four-host bar). Every returned alias is unique.
 */
export function shortHostNames(labels: readonly string[]): string[] {
  const list = Array.isArray(labels) ? labels.map((label) => String(label ?? "")) : [];
  if (list.length === 0) return [];
  const candidates = list.map((label) => shortNameCandidates(label));
  const preferredCounts = new Map<string, number>();
  for (const list of candidates) {
    const preferred = list[0] ?? "?";
    preferredCounts.set(preferred, (preferredCounts.get(preferred) ?? 0) + 1);
  }
  const result: string[] = new Array(list.length).fill("");
  const used = new Set<string>();
  for (let index = 0; index < list.length; index += 1) {
    const preferred = candidates[index]![0] ?? "?";
    if (preferredCounts.get(preferred) === 1 && !used.has(preferred)) {
      result[index] = preferred;
      used.add(preferred);
    }
  }
  for (let index = 0; index < list.length; index += 1) {
    if (result[index]) continue;
    let chosen: string | null = null;
    for (const candidate of candidates[index]!) {
      if (!used.has(candidate)) { chosen = candidate; break; }
    }
    if (chosen === null) {
      const base = candidates[index]![0] ?? "?";
      let suffix = 2;
      while (used.has(`${base}${suffix}`)) suffix += 1;
      chosen = `${base}${suffix}`;
    }
    result[index] = chosen;
    used.add(chosen);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Display boundary
// ---------------------------------------------------------------------------
export function shouldRenderHostResourceBar(input: {
  readonly platformOS?: string | null;
  readonly layoutPlatform?: string | null;
  readonly compact?: boolean | null;
  readonly viewportWidth?: number | null;
}): boolean {
  const os = typeof input.platformOS === "string" ? input.platformOS : "";
  if (os === "ios" || os === "android") return true;
  const layoutPlatform = typeof input.layoutPlatform === "string" ? input.layoutPlatform : "";
  if (layoutPlatform === "ios" || layoutPlatform === "android") return true;
  if (input.compact === true) return true;
  const width = input.viewportWidth;
  return typeof width === "number" && Number.isFinite(width) && width > 0 && width <= MOBILE_RESOURCE_BAR_MAX_VIEWPORT_WIDTH;
}

// ---------------------------------------------------------------------------
// Strictly in-memory preferences (never storage/disk/logs)
// ---------------------------------------------------------------------------
export interface HostResourcePreferences {
  readonly collapsed: boolean;
  readonly intervalSec: HostResourceRefreshSec;
}

const DEFAULT_PREFERENCES: HostResourcePreferences = Object.freeze({ collapsed: true, intervalSec: DEFAULT_HOST_RESOURCE_REFRESH_SEC });
let memoryPreferences: HostResourcePreferences = DEFAULT_PREFERENCES;

export function normalizeHostResourceRefreshSec(value: unknown): HostResourceRefreshSec {
  return (HOST_RESOURCE_REFRESH_OPTIONS_SEC as readonly number[]).includes(value as number)
    ? (value as HostResourceRefreshSec)
    : DEFAULT_HOST_RESOURCE_REFRESH_SEC;
}

export function readHostResourcePreferences(): HostResourcePreferences {
  return memoryPreferences;
}

export function writeHostResourcePreferences(patch: Partial<{ collapsed: unknown; intervalSec: unknown }>): HostResourcePreferences {
  const nextCollapsed = typeof patch?.collapsed === "boolean" ? patch.collapsed : memoryPreferences.collapsed;
  const nextInterval = patch?.intervalSec === undefined
    ? memoryPreferences.intervalSec
    : normalizeHostResourceRefreshSec(patch.intervalSec);
  if (nextCollapsed !== memoryPreferences.collapsed || nextInterval !== memoryPreferences.intervalSec) {
    memoryPreferences = Object.freeze({ collapsed: nextCollapsed, intervalSec: nextInterval });
  }
  return memoryPreferences;
}

export function resetHostResourcePreferences(): void {
  memoryPreferences = DEFAULT_PREFERENCES;
}

// ---------------------------------------------------------------------------
// Monitor: polling, bounded per-host requests, generation cancellation
// ---------------------------------------------------------------------------
const DEFAULT_SCHEDULER: HostResourceMonitorScheduler = {
  setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
  setInterval: (callback, delayMs) => globalThis.setInterval(callback, delayMs),
  clearInterval: (handle) => globalThis.clearInterval(handle as ReturnType<typeof setInterval>),
};

export class HostResourceTimeoutError extends Error {
  readonly code = "timeout";
  constructor(timeoutMs: number) {
    super(`host resource request timed out after ${timeoutMs}ms`);
    this.name = "HostResourceTimeoutError";
  }
}

class HostResourceCancelledError extends Error {
  constructor() {
    super("host resource request cancelled");
    this.name = "HostResourceCancelledError";
  }
}

interface Cancellation {
  readonly aborted: boolean;
  add(listener: () => void): void;
  remove(listener: () => void): void;
  abort(): void;
}

function createCancellation(): Cancellation {
  let aborted = false;
  const listeners = new Set<() => void>();
  return {
    get aborted() { return aborted; },
    add(listener) { if (!aborted) listeners.add(listener); },
    remove(listener) { listeners.delete(listener); },
    abort() {
      if (aborted) return;
      aborted = true;
      const pending = [...listeners];
      listeners.clear();
      for (const listener of pending) {
        try { listener(); } catch { /* cancellation listeners are best-effort */ }
      }
    },
  };
}

function raceWithTimeout<T>(
  invoke: () => T | Promise<T>,
  timeoutMs: number,
  cancel: Cancellation,
  scheduler: HostResourceMonitorScheduler,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (cancel.aborted) { reject(new HostResourceCancelledError()); return; }
    let settled = false;
    let timer: unknown = null;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      if (timer !== null) { scheduler.clearTimeout(timer); timer = null; }
      reject(new HostResourceCancelledError());
    };
    const cleanup = () => {
      cancel.remove(onAbort);
      if (timer !== null) { scheduler.clearTimeout(timer); timer = null; }
    };
    cancel.add(onAbort);
    timer = scheduler.setTimeout(() => {
      if (settled) return;
      settled = true;
      cancel.remove(onAbort);
      timer = null;
      reject(new HostResourceTimeoutError(timeoutMs));
    }, timeoutMs);
    try { (timer as { unref?: () => void } | null)?.unref?.(); } catch { /* browser numeric timer */ }
    let request: Promise<T>;
    try {
      request = Promise.resolve(invoke());
    } catch (error) {
      request = Promise.reject(error);
    }
    request.then(
      (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      },
    );
  });
}

const EMPTY_MONITOR_STATE: HostResourceMonitorState = Object.freeze({
  results: Object.freeze([]),
  samples: Object.freeze([]),
  loading: false,
  lastUpdatedAt: null,
});

export class HostResourceMonitor {
  private readonly scheduler: HostResourceMonitorScheduler;
  private readonly root: Record<PropertyKey, unknown>;
  private readonly timeoutMs: number;
  private readonly now: () => number;
  private readonly onChange: ((state: HostResourceMonitorState) => void) | undefined;
  private readonly listeners = new Set<(state: HostResourceMonitorState) => void>();
  private hosts: readonly HostResourceHost[] = Object.freeze([]);
  private hostsSignature = "";
  private active: boolean;
  private intervalSec: HostResourceRefreshSec;
  private intervalHandle: unknown = null;
  private generation = 0;
  private currentCancel: Cancellation | null = null;
  private disposed = false;
  private state: HostResourceMonitorState = EMPTY_MONITOR_STATE;

  constructor(options: HostResourceMonitorOptions = {}) {
    this.scheduler = { ...DEFAULT_SCHEDULER, ...(options.scheduler ?? {}) };
    this.root = (options.root ?? (globalThis as unknown as Record<PropertyKey, unknown>)) as Record<PropertyKey, unknown>;
    this.timeoutMs = typeof options.timeoutMs === "number" && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_HOST_RESOURCE_TIMEOUT_MS;
    this.now = options.now ?? (() => Date.now());
    this.onChange = options.onChange;
    this.intervalSec = normalizeHostResourceRefreshSec(options.intervalSec);
    this.active = options.active === true;
    if (options.hosts) this.applyHosts(options.hosts, false);
    if (this.active) {
      this.startInterval();
      void this.refresh();
    }
  }

  getState(): HostResourceMonitorState {
    return this.state;
  }

  subscribe(listener: (state: HostResourceMonitorState) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private publish(next: HostResourceMonitorState): void {
    if (this.disposed && this.active) return;
    this.state = Object.freeze({
      results: Object.freeze([...next.results]),
      samples: Object.freeze([...next.samples]),
      loading: next.loading === true,
      lastUpdatedAt: next.lastUpdatedAt,
    });
    try { this.onChange?.(this.state); } catch { /* observers must not break polling */ }
    for (const listener of [...this.listeners]) {
      if (this.disposed) break;
      try { listener(this.state); } catch { /* observers must not break polling */ }
    }
  }

  private applyHosts(hosts: readonly HostResourceHost[], notifyChange: boolean): void {
    const normalized: HostResourceHost[] = [];
    if (Array.isArray(hosts)) {
      for (const host of hosts) {
        if (!host || typeof host.serverId !== "string" || host.serverId.length === 0) continue;
        normalized.push(Object.freeze({
          serverId: host.serverId,
          label: typeof host.label === "string" && host.label.length > 0 ? host.label : host.serverId,
          status: typeof host.status === "string" ? host.status : "offline",
        }));
      }
    }
    const frozen = Object.freeze(normalized);
    const signature = frozen.map((h) => `${h.serverId}\u0000${h.label}\u0000${h.status}`).join("\u0001");
    if (signature === this.hostsSignature) return;
    this.hosts = frozen;
    this.hostsSignature = signature;
    if (notifyChange && this.active && !this.disposed) void this.refresh();
  }

  setHosts(hosts: readonly HostResourceHost[]): void {
    if (this.disposed) return;
    this.applyHosts(hosts, true);
  }

  setIntervalSec(value: number): void {
    if (this.disposed) return;
    const next = normalizeHostResourceRefreshSec(value);
    if (next === this.intervalSec) return;
    this.intervalSec = next;
    if (this.active) {
      this.stopInterval();
      this.startInterval();
    }
  }

  setActive(active: boolean): void {
    if (this.disposed) return;
    const next = active === true;
    if (next === this.active) return;
    this.active = next;
    if (next) {
      this.startInterval();
      void this.refresh();
      return;
    }
    this.stopInterval();
    this.abortCurrent();
    this.generation += 1;
    if (this.state.loading) {
      this.publish({ results: this.state.results, samples: this.state.samples, loading: false, lastUpdatedAt: this.state.lastUpdatedAt });
    }
  }

  private startInterval(): void {
    this.stopInterval();
    if (!this.active || this.disposed) return;
    const handle = this.scheduler.setInterval(() => {
      if (!this.active || this.disposed) return;
      void this.refresh();
    }, this.intervalSec * 1000);
    try { (handle as { unref?: () => void } | null)?.unref?.(); } catch { /* browser numeric timer */ }
    this.intervalHandle = handle;
  }

  private stopInterval(): void {
    if (this.intervalHandle === null) return;
    const handle = this.intervalHandle;
    this.intervalHandle = null;
    try { this.scheduler.clearInterval(handle); } catch { /* stale timer handle */ }
  }

  private abortCurrent(): void {
    const current = this.currentCancel;
    this.currentCancel = null;
    if (current) current.abort();
  }

  /**
   * Refresh every online host concurrently (one bounded request per host with
   * a registered CHO executor). Supersedes any in-flight generation: its late
   * responses are cancelled and can never publish. Resolves after the latest
   * generation settles or is ignored.
   */
  refresh(): Promise<void> {
    if (this.disposed || !this.active) return Promise.resolve();
    this.abortCurrent();
    const generation = (this.generation += 1);
    const cancel = createCancellation();
    this.currentCancel = cancel;
    this.publish({ results: this.state.results, samples: this.state.samples, loading: true, lastUpdatedAt: this.state.lastUpdatedAt });
    const online = this.hosts.filter((host) => host.status === "online");
    if (online.length === 0) {
      if (generation === this.generation && !cancel.aborted && !this.disposed) {
        this.currentCancel = null;
        let timestamp: number | null = null;
        try { timestamp = this.now(); } catch { timestamp = null; }
        this.publish({ results: [], samples: [], loading: false, lastUpdatedAt: timestamp });
      }
      return Promise.resolve();
    }
    const executors = new Map<string, HostResourceExecutor>();
    for (const executor of readHostResourceExecutors(this.root)) {
      if (!executors.has(executor.serverId)) executors.set(executor.serverId, executor);
    }
    const tasks = online.map(async (host): Promise<HostResourceHostResult> => {
      const executor = executors.get(host.serverId);
      if (!executor) return Object.freeze({ serverId: host.serverId, label: host.label, status: "unavailable" });
      try {
        const raw = await raceWithTimeout(() => executor.invoke(), this.timeoutMs, cancel, this.scheduler);
        const snapshot = parseHostResourceSnapshot(raw, host.serverId);
        if (!snapshot) return Object.freeze({ serverId: host.serverId, label: host.label, status: "invalid" });
        return Object.freeze({ serverId: host.serverId, label: host.label, status: "ready", snapshot });
      } catch (error) {
        if (error instanceof HostResourceTimeoutError) {
          return Object.freeze({ serverId: host.serverId, label: host.label, status: "timeout" });
        }
        return Object.freeze({ serverId: host.serverId, label: host.label, status: "error" });
      }
    });
    return Promise.all(tasks).then((results) => {
      if (this.disposed || !this.active || cancel.aborted || generation !== this.generation) return;
      this.currentCancel = null;
      const samples: HostResourceSample[] = [];
      for (const result of results) {
        if (result.status === "ready" && result.snapshot) {
          samples.push(Object.freeze({ serverId: result.serverId, label: result.label, snapshot: result.snapshot }));
        }
      }
      let timestamp: number | null = null;
      try { timestamp = this.now(); } catch { timestamp = null; }
      this.publish({ results, samples, loading: false, lastUpdatedAt: timestamp });
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.active = false;
    this.stopInterval();
    this.abortCurrent();
    this.generation += 1;
    this.listeners.clear();
  }
}
