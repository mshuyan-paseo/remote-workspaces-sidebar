/**
 * Faithful browser host doubles for the real-browser UI E2E (dispatch 82-A).
 *
 * esbuild aliases react-native and @getpaseo/plugin(/client)(/client/ui) to
 * this module, so the REAL sidebar components render into REAL DOM with the
 * real CSS layout engine and receive REAL clicks. RN primitives carry their
 * RN base styles; the host sidebar frame is a bounded column (SidebarViewSlot /
 * SidebarViewFrame contract, r26-test-audit report §〇.3).
 *
 * Data hooks implement the official query semantics (hosts/where/orderBy/
 * groupBy over snapshot.ref, same as the SDK projection used by the
 * ui-structure harness). useSettings serves a real revision-checked document
 * store: save(values, revision) answers true/false and publishes the next
 * revision, exactly the contract preference-sync.ts relies on. Archive and
 * removal doubles record every call (force flag, RPC payload) and validate
 * payloads through the REAL zod contracts.
 */
import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

// ---------------------------------------------------------------------------
// fixture state / controls
// ---------------------------------------------------------------------------
export const controls = window.fixture = {
  hosts: [],
  projects: [],
  workspaces: [],
  agents: [],
  selfServerId: 'h1',
  settings: { status: 'ready', values: null, revision: '1', saving: false, saveError: null, error: null },
  saveCalls: [],
  saveDelayMs: 0,
  saveInFlight: 0,
  saveInFlightMax: 0,
  archiveCalls: [],
  archiveWarnings: [],
  archiveImpl: null,
  removeCalls: [],
  removeImpl: async () => ({ removedWorkspaceIds: [] }),
  rpcCalls: [],
  toasts: [],
  copied: [],
  openedWorkspaces: [],
  openedProjects: [],
  openedAgents: [],
  openAgentImpl: null,
  agentArchiveCalls: [],
  agentArchiveImpl: null,
  useAgentsCalls: 0,
  // Test-only render probe: when non-null, every host primitive invocation
  // records its accessibilityLabel. Memoized rows that skip rendering invoke
  // no primitives, so the log measures the real re-render scope.
  renderLog: null,
  registrations: [],
  revision: 0,
  listeners: new Set(),
};
const bump = () => { controls.revision++; controls.listeners.forEach((listener) => listener()); };
const useFixtureRevision = () => useSyncExternalStore(
  (listener) => { controls.listeners.add(listener); return () => controls.listeners.delete(listener); },
  () => controls.revision,
);
controls.seed = (data) => {
  if (data.hosts) controls.hosts = data.hosts;
  if (data.projects) controls.projects = data.projects;
  if (data.workspaces) controls.workspaces = data.workspaces;
  if (data.agents) controls.agents = data.agents;
  if (data.settingsValues) controls.settings = { ...controls.settings, status: 'ready', values: data.settingsValues };
  bump();
};
controls.setArchiveWarnings = (warnings) => { controls.archiveWarnings = warnings; };
controls.archiveImpl = async (ref, options) => {
  if (!options?.force) {
    return {
      requestId: 'r-blocked', workspaceId: ref.id, archivedAt: null,
      error: '归档被主机安全检查阻止', warnings: controls.archiveWarnings,
    };
  }
  return { requestId: 'r-forced', workspaceId: ref.id, archivedAt: new Date().toISOString(), error: null };
};
controls.agentArchiveImpl = async (ref) => {
  controls.agents = controls.agents.filter((agent) => agent.ref?.key !== ref.key);
  bump();
  return { archivedAt: new Date().toISOString() };
};

// ---------------------------------------------------------------------------
// @getpaseo/plugin doubles
// ---------------------------------------------------------------------------
export const defineRpc = (contract) => contract;
export const defineSettings = (definition) => definition;

// ---------------------------------------------------------------------------
// @getpaseo/plugin/client doubles — official query semantics
// ---------------------------------------------------------------------------
function refId(ref) { return typeof ref === 'string' ? ref : (ref?.key ?? ref?.id ?? ''); }
function shallowEqual(left, right) {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  const leftKeys = Object.keys(left);
  if (leftKeys.length !== Object.keys(right).length) return false;
  return leftKeys.every((key) => Object.is(left[key], right[key]));
}
const subscribeFixture = (listener) => {
  controls.listeners.add(listener);
  return () => controls.listeners.delete(listener);
};
/**
 * Mirrors @getpaseo/plugin/client's usePaseoSelector +
 * useSyncExternalStoreWithSelector contract: the store notifies on every
 * revision, but a component only re-renders when its selection changes under
 * the supplied equality (shallowEqual for selectors, Object.is otherwise).
 */
function useFixtureSelection(select, equals) {
  const instRef = useRef(null);
  if (!instRef.current) instRef.current = { hasValue: false, value: null };
  const inst = instRef.current;
  const getSnapshot = () => {
    const next = select();
    if (!inst.hasValue) {
      inst.hasValue = true;
      inst.value = next;
      return next;
    }
    if (equals(inst.value, next)) return inst.value;
    inst.value = next;
    return next;
  };
  return useSyncExternalStore(subscribeFixture, getSnapshot, getSnapshot);
}
function collectionQuery(snapshots, query) {
  let items = [...snapshots];
  if (query?.hosts) items = items.filter((s) => query.hosts.includes(s.hostId));
  if (query?.where) items = items.filter(query.where);
  const orderBy = query?.orderBy;
  if (orderBy) {
    const cmp = typeof orderBy === 'function'
      ? orderBy
      : Array.isArray(orderBy)
        ? (a, b) => (a[orderBy[0]] > b[orderBy[0]] ? 1 : a[orderBy[0]] < b[orderBy[0]] ? -1 : 0) * (orderBy[1] === 'desc' ? -1 : 1)
        : (a, b) => (a[orderBy] > b[orderBy] ? 1 : a[orderBy] < b[orderBy] ? -1 : 0);
    items.sort(cmp);
  }
  const refs = items.map((s) => s.ref);
  if (!query?.groupBy) return refs;
  const groups = new Map();
  for (const snapshot of items) {
    const keys = query.groupBy(snapshot);
    for (const key of Array.isArray(keys) ? keys : [keys]) {
      const descriptor = typeof key === 'string' ? { key, title: null, color: null } : { key: key.key, title: key.title ?? null, color: key.color ?? null };
      if (!groups.has(descriptor.key)) groups.set(descriptor.key, { ...descriptor, items: [] });
      groups.get(descriptor.key).items.push(snapshot.ref);
    }
  }
  return [...groups.values()];
}
export function useHosts() { useFixtureRevision(); return controls.hosts; }
export function useWorkspaces(query) { useFixtureRevision(); return collectionQuery(controls.workspaces, query); }
export function useProjects(query) { useFixtureRevision(); return collectionQuery(controls.projects, query); }
export function useAgents(query) { controls.useAgentsCalls += 1; useFixtureRevision(); return collectionQuery(controls.agents, query); }
export function useWorkspace(ref, selector, equals) {
  const id = refId(ref);
  return useFixtureSelection(() => {
    const snapshot = controls.workspaces.find((w) => w.ref?.key === id || w.id === id) ?? null;
    return snapshot && selector ? selector(snapshot) : snapshot;
  }, equals ?? (selector ? shallowEqual : Object.is));
}
export function useAgent(ref, selector, equals) {
  const id = refId(ref);
  const hostId = typeof ref === 'object' && ref !== null && 'hostId' in ref ? ref.hostId : null;
  return useFixtureSelection(() => {
    const snapshot = controls.agents.find((agent) =>
      agent.ref?.key === id || (agent.id === id && (hostId == null || agent.hostId === hostId)),
    ) ?? null;
    return snapshot && selector ? selector(snapshot) : snapshot;
  }, equals ?? (selector ? shallowEqual : Object.is));
}
export function useProject(ref, selector, equals) {
  const id = refId(ref);
  return useFixtureSelection(() => {
    const snapshot = controls.projects.find((p) => p.ref?.key === id || p.id === id) ?? null;
    return snapshot && selector ? selector(snapshot) : snapshot;
  }, equals ?? (selector ? shallowEqual : Object.is));
}

const settingsParseCache = new Map();
export function useSettings(def) {
  useFixtureRevision();
  const state = controls.settings;
  const save = useCallback(async (values, revision) => {
    controls.saveCalls.push({ values, revision });
    controls.saveInFlight += 1;
    controls.saveInFlightMax = Math.max(controls.saveInFlightMax, controls.saveInFlight);
    try {
      if (controls.saveDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, controls.saveDelayMs));
      if (revision !== controls.settings.revision) return false;
      controls.settings = { ...controls.settings, values, revision: String(Number(revision) + 1) };
      bump();
      return true;
    } finally {
      controls.saveInFlight -= 1;
    }
  }, []);
  if (state.status !== 'ready') {
    return { status: state.status, error: state.error ?? null, save, reload: async () => {}, reset: async () => true };
  }
  const cacheKey = `${def?.id ?? 'settings'}:${state.revision}`;
  let values = settingsParseCache.get(cacheKey);
  if (!values) {
    values = def?.schema ? def.schema.parse(state.values) : state.values;
    settingsParseCache.set(cacheKey, values);
  }
  return { status: 'ready', values, revision: state.revision, saving: state.saving, saveError: state.saveError, error: null, save, reload: async () => {}, reset: async () => true };
}

export function usePaseo() {
  return {
    agents: {
      ref: (ref) => ({
        id: ref?.id ?? ref,
        archive: async () => {
          controls.agentArchiveCalls.push({ key: ref?.key ?? null, id: ref?.id ?? null, hostId: ref?.hostId ?? null });
          return controls.agentArchiveImpl(ref);
        },
      }),
    },
    workspaces: {
      ref: (ref) => ({
        archive: async (options) => {
          controls.archiveCalls.push({ key: ref.key, id: ref.id, options });
          return controls.archiveImpl(ref, options);
        },
        setPinned: async (pinned) => {
          const workspace = controls.workspaces.find((w) => w.ref.key === ref.key);
          if (workspace) workspace.pinnedAt = pinned ? new Date().toISOString() : null;
          bump();
          return { pinnedAt: workspace?.pinnedAt ?? null };
        },
        setTitle: async (title) => {
          const workspace = controls.workspaces.find((w) => w.ref.key === ref.key);
          if (workspace) workspace.title = title;
          bump();
          return { title };
        },
      }),
    },
    hosts: { list: async () => ({ self: { serverId: controls.selfServerId }, hosts: controls.hosts }) },
  };
}
export function getPaseoClient(serverId) {
  return {
    projects: {
      list: async () => ({ projects: controls.projects.filter((p) => p.hostId === serverId).map((p) => p.ref) }),
    },
  };
}
export function useRpc(contract) {
  return useCallback(async (input) => {
    controls.rpcCalls.push({ name: contract.name, input });
    const parsed = contract.input ? contract.input.parse(input) : input;
    if (contract.name === 'remote-workspaces-sidebar.remove-project') {
      controls.removeCalls.push(parsed);
      const result = await controls.removeImpl(parsed);
      return contract.output.parse(result);
    }
    throw new Error('unexpected rpc ' + contract.name);
  }, [contract.name]);
}

// ---------------------------------------------------------------------------
// react-native primitives
// ---------------------------------------------------------------------------
export const flat = (style) => Array.isArray(style)
  ? Object.assign({}, ...style.filter(Boolean).map(flat))
  : typeof style === 'function' ? flat(style({ pressed: false, hovered: false }))
  : typeof style === 'object' && style !== null ? style : {};

const layoutEntries = new WeakMap();
const sharedResizeObserver = typeof ResizeObserver === 'function'
  ? new ResizeObserver((entries) => {
    for (const entry of entries) {
      const record = layoutEntries.get(entry.target);
      if (!record) continue;
      const rect = entry.target.getBoundingClientRect();
      const width = Math.round(rect.width);
      const height = Math.round(rect.height);
      // Faithful to Paseo 0.22.2 react-native-web useElementLayout: singleton
      // ResizeObserver notifies only on initial observation or actual size change.
      if (record.hasReported && record.width === width && record.height === height) continue;
      record.hasReported = true;
      record.width = width;
      record.height = height;
      record.callbackRef.current?.({
        nativeEvent: { layout: { x: rect.left, y: rect.top, width: rect.width, height: rect.height } },
      });
    }
  })
  : null;

function useOnLayout(nodeRef, onLayout) {
  const callbackRef = useRef(onLayout);
  callbackRef.current = onLayout;
  const hasOnLayout = typeof onLayout === 'function';
  useLayoutEffect(() => {
    const node = nodeRef.current;
    if (!node || !hasOnLayout || !sharedResizeObserver) return undefined;
    layoutEntries.set(node, { hasReported: false, width: -1, height: -1, callbackRef });
    sharedResizeObserver.observe(node);
    return () => {
      sharedResizeObserver.unobserve(node);
      layoutEntries.delete(node);
    };
  }, [nodeRef, hasOnLayout]);
}

export const View = forwardRef(function View({ children, style, testID, onLayout, accessibilityLabel, accessibilityRole, pointerEvents, collapsable, ...rest }, ref) {
  const nodeRef = useRef(null);
  useImperativeHandle(ref, () => ({
    measureInWindow(callback) {
      const node = nodeRef.current;
      if (!node) return callback(0, 0, 0, 0);
      const rect = node.getBoundingClientRect();
      callback(rect.left, rect.top, rect.width, rect.height);
    },
  }), []);
  useOnLayout(nodeRef, onLayout);
  return (
    <div ref={nodeRef} data-testid={testID} role={accessibilityRole} aria-label={accessibilityLabel}
      style={{ boxSizing: 'border-box', display: 'flex', flexDirection: 'column', alignItems: 'stretch', flexShrink: 0, pointerEvents: pointerEvents === 'box-none' ? 'none' : (pointerEvents ?? 'auto'), ...flat(style) }}>
      {children}
    </div>
  );
});

export function Text({ children, style, numberOfLines, accessibilityRole, accessibilityLabel }) {
  const resolved = flat(style);
  // RN lineHeight is an absolute px value; React DOM treats a numeric
  // line-height as a unitless multiplier — convert to keep pixel fidelity.
  if (typeof resolved.lineHeight === 'number') resolved.lineHeight = `${resolved.lineHeight}px`;
  const clamp = numberOfLines
    ? { display: '-webkit-box', WebkitLineClamp: numberOfLines, WebkitBoxOrient: 'vertical', overflow: 'hidden' }
    : {};
  return <span role={accessibilityRole} aria-label={accessibilityLabel} style={{ whiteSpace: 'pre-wrap', ...resolved, ...clamp }}>{children}</span>;
}

export function Pressable({ children, style, onPress, onLongPress, disabled, accessibilityLabel, accessibilityRole, accessibilityState, testID }) {
  if (controls.renderLog && typeof accessibilityLabel === 'string') controls.renderLog.push(accessibilityLabel);
  const [pressed, setPressed] = useState(false);
  const isDisabled = Boolean(disabled || accessibilityState?.disabled);
  const resolved = typeof style === 'function' ? style({ pressed, hovered: false }) : style;
  return (
    <div role={accessibilityRole ?? 'button'} aria-label={accessibilityLabel} aria-disabled={isDisabled || undefined} data-testid={testID}
      onClick={isDisabled ? undefined : (event) => onPress?.(event)}
      onContextMenu={onLongPress ? (event) => { event.preventDefault(); if (!isDisabled) onLongPress(event); } : undefined}
      onPointerDown={() => setPressed(true)} onPointerUp={() => setPressed(false)} onPointerLeave={() => setPressed(false)}
      style={{ boxSizing: 'border-box', display: 'flex', flexDirection: 'column', alignItems: 'stretch', flexShrink: 0, pointerEvents: 'auto', cursor: isDisabled ? 'default' : 'pointer', ...flat(resolved) }}>
      {children}
    </div>
  );
}

export const ScrollView = forwardRef(function ScrollView({ children, style, contentContainerStyle, testID, onLayout }, ref) {
  const nodeRef = useRef(null);
  useImperativeHandle(ref, () => ({
    scrollTo({ y }) { if (nodeRef.current) nodeRef.current.scrollTop = y ?? 0; },
    scrollToEnd() { if (nodeRef.current) nodeRef.current.scrollTop = nodeRef.current.scrollHeight; },
  }), []);
  useOnLayout(nodeRef, onLayout);
  return (
    <div ref={nodeRef} data-scrollview="true" data-testid={testID}
      style={{ boxSizing: 'border-box', display: 'flex', flexDirection: 'column', flexGrow: 1, flexShrink: 1, overflowY: 'auto', pointerEvents: 'auto', ...flat(style) }}>
      <div data-scrollview-content="true" style={{ boxSizing: 'border-box', display: 'flex', flexDirection: 'column', flexShrink: 0, ...flat(contentContainerStyle) }}>
        {children}
      </div>
    </div>
  );
});

export function TextInput({ value, defaultValue, onChangeText, placeholder, accessibilityLabel, editable, style }) {
  return (
    <input aria-label={accessibilityLabel} placeholder={placeholder} disabled={editable === false}
      style={{ boxSizing: 'border-box', ...flat(style) }}
      {...(value !== undefined ? { value } : { defaultValue })}
      onChange={(event) => onChangeText?.(event.target.value)} />
  );
}

export function ActivityIndicator({ size }) {
  return <span data-activity-indicator="true" role="progressbar" style={{ display: 'inline-block', width: size === 'small' ? 14 : 20, height: size === 'small' ? 14 : 20, flexShrink: 0 }} />;
}

/** RN Modal: transparent full-screen overlay host (Android back is device-only). */
export function Modal({ visible, children }) {
  if (visible === false) return null;
  return createPortal(<div data-rn-modal="true" style={{ position: 'fixed', inset: 0, zIndex: 1000 }}>{children}</div>, document.body);
}

export const AppState = {
  currentState: 'active',
  addEventListener() { return { remove() {} }; },
};

export const StyleSheet = {
  create: (styles) => styles,
  flatten: flat,
  absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  hairlineWidth: 1,
};

export const Platform = { OS: 'web', select(options) { return options[this.OS] ?? options.default; } };
export function useWindowDimensions() {
  const [size, setSize] = useState({ width: window.innerWidth, height: window.innerHeight });
  useEffect(() => {
    const onResize = () => setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return { ...size, scale: 1, fontScale: 1 };
}
export const Dimensions = { get: () => ({ width: window.innerWidth, height: window.innerHeight }) };

// ---------------------------------------------------------------------------
// @getpaseo/plugin/client/ui doubles
// ---------------------------------------------------------------------------
export function Icon({ name, size }) {
  return <span data-icon={name} style={{ display: 'inline-block', width: size ?? 16, height: size ?? 16, flexShrink: 0 }} />;
}
export function ProjectIcon({ project, size, displayName }) {
  return <span data-project-icon={displayName ?? project?.id ?? ''} style={{ display: 'inline-block', width: size ?? 16, height: size ?? 16, flexShrink: 0 }} />;
}
export async function copyText(text) { controls.copied.push(text); }
export function useToast() {
  return {
    show(message, options) { controls.toasts.push({ kind: 'show', message, variant: options?.variant ?? 'default' }); },
    error(message) { controls.toasts.push({ kind: 'error', message }); },
  };
}
export function Loading() { return <span data-loading="true" role="progressbar" />; }
export function SettingsSection({ title, children }) { return <div data-settings-section={title}>{children}</div>; }
export function SettingsSwitch({ label, value, onValueChange, disabled }) {
  return <div role="switch" aria-label={label} aria-checked={Boolean(value)} aria-disabled={disabled || undefined} onClick={disabled ? undefined : () => onValueChange?.(!value)}>{label}</div>;
}
export function SettingsSelect({ label, value, options, onValueChange, disabled }) {
  return (
    <select aria-label={label} value={value} disabled={disabled} onChange={(event) => onValueChange?.(event.target.value)}>
      {(options ?? []).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  );
}

// ---------------------------------------------------------------------------
// Faithful Paseo 0.22.2 host shell: bounded sidebar view frame
// ---------------------------------------------------------------------------
export function SidebarViewFrame({ children }) {
  return (
    <div data-testid="sidebar-view-frame"
      style={{ height: '100vh', width: 300, display: 'flex', flexDirection: 'column', boxSizing: 'border-box', borderRight: '1px solid #d4d4d8', background: '#ffffff' }}>
      {children}
    </div>
  );
}

export const theme = {
  colors: {
    surface0: '#ffffff', surface1: '#f4f4f5', surface2: '#e4e4e7', border: '#d4d4d8',
    foreground: '#09090b', foregroundMuted: '#71717a', accent: '#16a34a', accentForeground: '#ffffff',
    statusSuccess: '#22c55e', statusWarning: '#d97706', statusDanger: '#dc2626',
  },
  fontSize: { sm: 12, base: 14 },
};
