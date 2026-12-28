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
  renameCalls: [],
  renameImpl: async () => ({ ok: true, code: 'renamed', message: '会话名称已更新。' }),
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
  // R160: optional theme/frame overrides used by the light+dark layout test.
  // They are read by the fixture host at mount time; existing tests leave them null.
  theme: null,
  frameBackground: null,
  frameBorderColor: null,
  // Test-only render probe: when non-null, every host primitive invocation
  // records its accessibilityLabel. Memoized rows that skip rendering invoke
  // no primitives, so the log measures the real re-render scope.
  renderLog: null,
  registrations: [],
  revision: 0,
  listeners: new Set(),
  // R160 addendum 4: public getPaseoClient(serverId).agents.list(subscribe)
  // double. null = synthesize complete snapshots from controls.agents; an
  // explicit array lets tests withhold/advance complete data independently.
  fullAgents: null,
  // RWS-01: the complete directory subscription and the light useAgents
  // projection are independent host channels. `failFullAgents()` invalidates
  // live complete subscriptions and makes later list/retry calls fail while
  // the directory retains its last complete snapshots; `updateLightAgents()`
  // advances ONLY the light projection without touching that stale complete
  // data. Together they faithfully reproduce "complete directory degraded +
  // retained old snapshot, light rows already updated/new" worst-case timing.
  fullAgentsError: null,
  agentApi: { calls: [], subscriptions: [], released: 0, cursorPages: [] },
  // R101: faithful silent transport drop/reconnect for the complete agent
  // subscription plus controllable cursor pages (hold/fail) and a server-side
  // page-size cap so multi-page baselines are reproducible with few agents.
  // Cursor pages use the real updated_at keyset (updatedAt DESC, id ASC,
  // opaque cursor = last row key); reconnect rotates the server subscriptionId
  // and can deliver buffered agent_updates right behind the fresh snapshot.
  fullAgentsPageLimit: null,
  fullAgentsPageError: null,
  fullAgentsPageGate: { holding: false, waiting: [] },
  // r9-fix: optional selected workspace for real computed-style checks.
  activeWorkspace: null,
};
const fullAgentSubscriptions = new Set();
function notifyFullAgentSubscriptions() {
  for (const record of [...fullAgentSubscriptions]) {
    if (record.released || !record.observer || !record.transportConnected) continue;
    const next = new Map(fullAgentsForHost(record.serverId, record.includeBackground).map((agent) => [agent.id, agent]));
    for (const [id, previous] of record.sent) {
      if (!next.has(id)) record.observer.update({ type: 'agent_update', payload: { kind: 'remove', agentId: id, subscriptionId: record.subscriptionId } });
      void previous;
    }
    for (const [id, agent] of next) {
      const before = record.sent.get(id);
      if (!before || JSON.stringify(before) !== JSON.stringify(agent)) {
        record.observer.update({ type: 'agent_update', payload: { kind: 'upsert', agent, subscriptionId: record.subscriptionId } });
      }
    }
    record.sent = next;
  }
}
const bump = () => { controls.revision++; notifyFullAgentSubscriptions(); controls.listeners.forEach((listener) => listener()); };
const bumpLightOnly = () => { controls.revision++; controls.listeners.forEach((listener) => listener()); };
const useFixtureRevision = () => useSyncExternalStore(
  (listener) => { controls.listeners.add(listener); return () => controls.listeners.delete(listener); },
  () => controls.revision,
);
controls.seed = (data) => {
  if (data.hosts) controls.hosts = data.hosts;
  if (data.projects) controls.projects = data.projects;
  if (data.workspaces) controls.workspaces = data.workspaces;
  if (data.agents) controls.agents = data.agents;
  if ('fullAgents' in data) controls.fullAgents = data.fullAgents;
  if (data.settingsValues) controls.settings = { ...controls.settings, status: 'ready', values: data.settingsValues };
  bump();
};
controls.setArchiveWarnings = (warnings) => { controls.archiveWarnings = warnings; };
controls.updateLightAgents = (agents) => { controls.agents = agents; bumpLightOnly(); };
controls.failFullAgents = (message = 'Paseo complete agent directory degraded') => {
  controls.fullAgentsError = message;
  for (const record of [...fullAgentSubscriptions]) {
    if (record.released || !record.observer) continue;
    try {
      record.observer.error?.(new Error(message));
    } catch {
      // The real directory treats a throwing observer error as a failed connection too.
    }
  }
};
controls.recoverFullAgents = () => { controls.fullAgentsError = null; };
// R101: OwnedSubscriptions.disconnected() clears routes without notifying observers.
controls.disconnectFullAgents = (serverId) => {
  for (const record of [...fullAgentSubscriptions]) {
    if (record.released || !record.observer || !record.transportConnected) continue;
    if (serverId !== undefined && record.serverId !== serverId) continue;
    record.transportConnected = false;
    record.disconnects += 1;
  }
};
// R101: OwnedSubscriptions.restore() restarts the same registration and the server
// answers with a fresh full snapshot delivered to the SAME observer. No error,
// no release, no new client subscription object; the server rotates subscriptionId.
// `bufferedUpdates` mimic server frames delivered immediately after the snapshot.
controls.reconnectFullAgents = (serverId, bufferedUpdates = []) => {
  let reconnected = 0;
  for (const record of [...fullAgentSubscriptions]) {
    if (record.released || !record.observer || record.transportConnected) continue;
    if (serverId !== undefined && record.serverId !== serverId) continue;
    const { entries, pageInfo } = buildFullAgentsResponse(record.serverId, record.includeBackground, false, null, record.listenLimit);
    const all = fullAgentsForHost(record.serverId, record.includeBackground).filter((agent) => !agent.archivedAt);
    record.transportConnected = true;
    record.snapshots += 1;
    record.reconnects += 1;
    const nextSubscriptionId = `full-section-${record.serverId}-${record.index}-r${record.reconnects}`;
    record.subscriptionId = nextSubscriptionId;
    if (record.subscription) record.subscription.subscriptionId = nextSubscriptionId;
    record.subscriptionIds.push(nextSubscriptionId);
    record.sent = new Map(all.map((agent) => [agent.id, agent]));
    record.observer.snapshot({
      requestId: `full-agents-reconnect-${record.serverId}-${record.reconnects}`,
      subscriptionId: nextSubscriptionId,
      entries,
      pageInfo,
    });
    for (const update of Array.isArray(bufferedUpdates) ? bufferedUpdates : []) {
      if (update?.kind === 'upsert' && update.agent?.id) {
        applyFullAgentServerUpdate(record, update);
        const delivered = fullAgentsForHost(record.serverId, record.includeBackground).find((agent) => agent.id === update.agent.id);
        if (delivered && !record.released && record.observer) {
          record.observer.update({ type: 'agent_update', payload: { kind: 'upsert', agent: delivered, subscriptionId: nextSubscriptionId } });
        }
      } else if (update?.kind === 'remove' && update.agentId) {
        applyFullAgentServerUpdate(record, update);
        if (!record.released && record.observer) {
          record.observer.update({ type: 'agent_update', payload: { kind: 'remove', agentId: update.agentId, subscriptionId: nextSubscriptionId } });
        }
      }
    }
    reconnected += 1;
  }
  return reconnected;
};
function applyFullAgentServerUpdate(record, update) {
  const explicit = Array.isArray(controls.fullAgents);
  const source = explicit ? controls.fullAgents : controls.agents;
  const belongs = (agent) => (agent.hostId ?? agent.ref?.hostId ?? controls.selfServerId) === record.serverId;
  let next = source.slice();
  if (update.kind === 'upsert') {
    next = next.filter((agent) => !(agent.id === update.agent.id && belongs(agent)));
    next.push({ ...update.agent, hostId: update.agent.hostId ?? update.agent.ref?.hostId ?? record.serverId });
  } else if (update.kind === 'remove') {
    next = next.filter((agent) => !(agent.id === update.agentId && belongs(agent)));
  }
  if (explicit) controls.fullAgents = next; else controls.agents = next;
  const all = fullAgentsForHost(record.serverId, record.includeBackground).filter((agent) => !agent.archivedAt);
  record.sent = new Map(all.map((agent) => [agent.id, agent]));
}
controls.holdFullAgentPages = () => { controls.fullAgentsPageGate = { holding: true, waiting: [] }; };
controls.releaseFullAgentPages = () => {
  const gate = controls.fullAgentsPageGate;
  gate.holding = false;
  const waiting = gate.waiting.splice(0);
  for (const entry of waiting) entry.resolve(entry.response);
  return waiting.length;
};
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
  if (Array.isArray(controls.fullAgents)) {
    controls.fullAgents = controls.fullAgents.filter((agent) => !(agent.id === ref.id && (agent.hostId ?? agent.ref?.hostId ?? controls.selfServerId) === ref.hostId));
  }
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
    agents: {
      list: async (options = {}) => {
        controls.agentApi.calls.push({ serverId, options: JSON.parse(JSON.stringify(options)) });
        const host = controls.hosts.find((candidate) => candidate.serverId === serverId);
        if (!host || host.status !== 'online') throw new Error(`Paseo host is disconnected: ${serverId}`);
        const cursor = options.page?.cursor ?? null;
        // Real cursor pages are a network round trip: buffered frames delivered right
        // after the snapshot (same turn) can update the directory before the server
        // materialises the updated_at keyset page.
        if (!options.subscribe && cursor !== null) await Promise.resolve();
        if (controls.fullAgentsError) throw new Error(controls.fullAgentsError);
        const includeBackground = Boolean(options.includeBackground || options.filter?.includeBackground);
        const requestId = `full-agents-${controls.agentApi.calls.length}`;
        if (!options.subscribe && cursor !== null && controls.fullAgentsPageError) throw new Error(controls.fullAgentsPageError);
        const includeArchived = options.filter?.includeArchived === true;
        const limit = effectiveFullAgentLimit(options.page?.limit);
        const { entries, pageInfo } = buildFullAgentsResponse(serverId, includeBackground, includeArchived, cursor, limit);
        if (!options.subscribe) {
          if (cursor !== null) controls.agentApi.cursorPages.push({ serverId, cursor, entryIds: entries.map((entry) => entry.agent.id) });
          const response = { requestId, entries, pageInfo };
          if (cursor !== null && controls.fullAgentsPageGate.holding) {
            return await new Promise((resolve) => { controls.fullAgentsPageGate.waiting.push({ resolve, response }); });
          }
          return response;
        }
        const subscriptionId = `full-section-${serverId}-${controls.agentApi.subscriptions.length + 1}`;
        const record = {
          serverId, subscriptionId, includeBackground, released: false, observer: null,
          transportConnected: true, disconnects: 0, reconnects: 0, snapshots: 1, listenLimit: limit,
          index: controls.agentApi.subscriptions.length + 1, subscriptionIds: [subscriptionId],
          sent: new Map(entries.map((entry) => [entry.agent.id, entry.agent])),
        };
        const subscription = {
          subscriptionId,
          subscribe(observer) {
            record.observer = observer;
            observer.snapshot({ requestId, subscriptionId, entries, pageInfo });
            return () => { if (record.observer === observer) record.observer = null; };
          },
          release: async () => {
            if (record.released) return;
            record.released = true;
            record.transportConnected = false;
            record.observer = null;
            fullAgentSubscriptions.delete(record);
            controls.agentApi.released += 1;
          },
        };
        record.subscription = subscription;
        fullAgentSubscriptions.add(record);
        controls.agentApi.subscriptions.push(record);
        return { requestId, subscriptionId, entries, pageInfo, subscription };
      },
    },
  };
}

function effectiveFullAgentLimit(requested) {
  const base = typeof requested === 'number' && Number.isFinite(requested) ? requested : 200;
  const cap = controls.fullAgentsPageLimit;
  return typeof cap === 'number' && cap > 0 ? Math.min(base, cap) : base;
}

function fullAgentUpdatedMs(agent) {
  const parsed = Date.parse(agent?.updatedAt ?? '');
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Real host updated_at keyset order: newest first, id ascending on equal timestamps. */
function compareFullAgentKeys(leftMs, leftId, rightMs, rightId) {
  if (leftMs !== rightMs) return rightMs - leftMs;
  if (leftId === rightId) return 0;
  return leftId < rightId ? -1 : 1;
}

function encodeFullAgentCursor(agent) {
  return btoa(JSON.stringify([agent.updatedAt ?? '', agent.id]));
}

function decodeFullAgentCursor(cursor) {
  try {
    const parsed = JSON.parse(atob(String(cursor)));
    if (Array.isArray(parsed) && typeof parsed[0] === 'string' && typeof parsed[1] === 'string') {
      const parsedMs = Date.parse(parsed[0]);
      return { id: parsed[1], ms: Number.isFinite(parsedMs) ? parsedMs : 0 };
    }
  } catch {
    // fall through to the explicit invalid-cursor error
  }
  throw new Error(`invalid updated_at keyset cursor: ${String(cursor)}`);
}

function buildFullAgentsResponse(serverId, includeBackground, includeArchived, cursor, limit) {
  const all = fullAgentsForHost(serverId, includeBackground).filter((agent) => includeArchived || !agent.archivedAt);
  const sorted = all.slice().sort((left, right) => compareFullAgentKeys(fullAgentUpdatedMs(left), left.id, fullAgentUpdatedMs(right), right.id));
  let candidates = sorted;
  if (cursor !== null && cursor !== undefined) {
    const boundary = decodeFullAgentCursor(cursor);
    candidates = sorted.filter((agent) => compareFullAgentKeys(fullAgentUpdatedMs(agent), agent.id, boundary.ms, boundary.id) > 0);
  }
  const slice = candidates.slice(0, limit);
  const last = slice[slice.length - 1];
  const hasMore = candidates.length > slice.length;
  return {
    entries: slice.map((agent) => ({ agent, project: null })),
    pageInfo: {
      hasMore,
      nextCursor: hasMore && last ? encodeFullAgentCursor(last) : null,
      prevCursor: cursor ?? null,
      totalCount: all.length,
    },
  };
}

/**
 * Complete PaseoAgent-shaped snapshots for the public agents.list double.
 * Production reads only complete payload fields; light controls.agents extras
 * (waitingOn/pendingPermissions/backgroundWork.runningCount) are projected as-is
 * so browser tests can feed realistic data through the real official function.
 */
function fullAgentsForHost(serverId, includeBackground) {
  const explicit = Array.isArray(controls.fullAgents);
  const source = explicit ? controls.fullAgents : controls.agents;
  return source
    .filter((agent) => (agent.hostId ?? agent.ref?.hostId ?? controls.selfServerId) === serverId)
    .map((agent) => {
      const backgroundWork = agent.backgroundWork && typeof agent.backgroundWork.count === 'number'
        ? {
            count: agent.backgroundWork.count,
            ...(typeof agent.backgroundWork.runningCount === 'number' ? { runningCount: agent.backgroundWork.runningCount } : {}),
            ...(typeof agent.backgroundWork.heartbeatCount === 'number' ? { heartbeatCount: agent.backgroundWork.heartbeatCount } : {}),
          }
        : { count: 0 };
      return {
        id: agent.id,
        status: agent.status,
        updatedAt: agent.updatedAt ?? '2026-12-01T00:00:00.000Z',
        waitingOn: agent.waitingOn ?? null,
        ...(typeof agent.pendingPermissionCount === 'number' ? { pendingPermissionCount: agent.pendingPermissionCount } : {}),
        pendingPermissions: Array.isArray(agent.pendingPermissions) ? agent.pendingPermissions : [],
        backgroundWork,
        requiresAttention: agent.requiresAttention === true,
        attentionReason: agent.attentionReason ?? null,
        background: agent.background === true,
        archivedAt: agent.archivedAt ?? null,
        title: agent.title ?? null,
        // R201: the complete public agent payload carries the same parent /
        // lineage fields as the light snapshot (parentAgentId, parentAgent ref
        // and the own label map, including paseo.parent-agent-id /
        // paseo.parent-server-id). Project them faithfully so both snapshot
        // paths are exercised against real fixture shapes.
        ...(agent.parentAgentId !== undefined ? { parentAgentId: agent.parentAgentId } : {}),
        ...(agent.parentAgent !== undefined ? { parentAgent: agent.parentAgent } : {}),
        ...(agent.labels !== undefined ? { labels: agent.labels } : {}),
        // R50: the complete PaseoAgent snapshot carries the plugin-owned metadata
        // document (session-workbench-choices) verbatim; nothing is synthesized.
        ...(agent.metadata !== undefined ? { metadata: agent.metadata } : {}),
      };
    })
    .filter((agent) => includeBackground || !agent.background);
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
    if (contract.name === 'remote-workspaces-sidebar.rename-session') {
      controls.renameCalls.push(parsed);
      const result = await controls.renameImpl(parsed);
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

/**
 * Translate the React Native style shorthands used by the real plugin into
 * the CSS properties react-native-web emits. React DOM ignores unknown keys
 * such as paddingHorizontal/paddingVertical, and CSS border-width computes to
 * 0 unless a border-style exists (RN/RN-web default to solid). Without this
 * translation buttons lose their entire padding and border and report a
 * smaller box than the actual host, which made confirm-footer screenshots lie.
 */
export const rnStyle = (style) => {
  const source = flat(style);
  const css = {};
  const assignPair = (prefix, suffixA, suffixB, value) => {
    css[`${prefix}${suffixA}`] = value;
    css[`${prefix}${suffixB}`] = value;
  };
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if (key === 'paddingHorizontal') assignPair('padding', 'Left', 'Right', value);
    else if (key === 'paddingVertical') assignPair('padding', 'Top', 'Bottom', value);
    else if (key === 'marginHorizontal') assignPair('margin', 'Left', 'Right', value);
    else if (key === 'marginVertical') assignPair('margin', 'Top', 'Bottom', value);
    else css[key] = value;
  }
  // Only the all-sides shorthand justifies borderStyle:"solid". Setting it
  // for a single side would give CSS's initial `medium` width to the other
  // three sides and paint black outlines that the real RN style never had.
  if (css.borderStyle === undefined && Number(css.borderWidth) > 0) css.borderStyle = 'solid';
  for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
    const widthKey = `border${side}Width`;
    const styleKey = `border${side}Style`;
    if (css[styleKey] === undefined && Number(css[widthKey]) > 0) css[styleKey] = 'solid';
  }
  return css;
};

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
      style={{ boxSizing: 'border-box', display: 'flex', flexDirection: 'column', alignItems: 'stretch', flexShrink: 0, pointerEvents: pointerEvents === 'box-none' ? 'none' : (pointerEvents ?? 'auto'), ...rnStyle(style) }}>
      {children}
    </div>
  );
});

export function Text({ children, style, numberOfLines, accessibilityRole, accessibilityLabel, testID }) {
  const resolved = rnStyle(style);
  // RN lineHeight is an absolute px value; React DOM treats a numeric
  // line-height as a unitless multiplier — convert to keep pixel fidelity.
  if (typeof resolved.lineHeight === 'number') resolved.lineHeight = `${resolved.lineHeight}px`;
  const clamp = numberOfLines
    ? { display: '-webkit-box', WebkitLineClamp: numberOfLines, WebkitBoxOrient: 'vertical', overflow: 'hidden', textOverflow: 'ellipsis' }
    : {};
  return <span role={accessibilityRole} aria-label={accessibilityLabel} data-testid={testID} style={{ whiteSpace: 'pre-wrap', ...resolved, ...clamp }}>{children}</span>;
}

// R9: RN-web Pressable forwards its ref to a focusable host node (tabIndex 0
// unless disabled) and exposes focus()/blur(). The keyboard-focus recovery
// tests need the same contract from this double.
export const Pressable = forwardRef(function Pressable({ children, style, onPress, onLongPress, onPressIn, onPressOut, onHoverIn, onHoverOut, onFocus, onBlur, disabled, accessibilityLabel, accessibilityRole, accessibilityState, hitSlop, testID, "aria-expanded": ariaExpanded, "aria-selected": ariaSelected }, ref) {
  if (controls.renderLog && typeof accessibilityLabel === 'string') controls.renderLog.push(accessibilityLabel);
  const [pressed, setPressed] = useState(false);
  const isDisabled = Boolean(disabled || accessibilityState?.disabled);
  const resolved = typeof style === 'function' ? style({ pressed, hovered: false }) : style;
  const nodeRef = useRef(null);
  useImperativeHandle(ref, () => ({
    focus() { nodeRef.current?.focus(); },
    blur() { nodeRef.current?.blur(); },
    measureInWindow(callback) {
      const node = nodeRef.current;
      if (!node) return callback(0, 0, 0, 0);
      const rect = node.getBoundingClientRect();
      callback(rect.left, rect.top, rect.width, rect.height);
    },
  }), []);
  return (
    <div ref={nodeRef} role={accessibilityRole ?? 'button'} aria-label={accessibilityLabel} aria-disabled={isDisabled || undefined} aria-expanded={ariaExpanded} aria-selected={ariaSelected} data-hitslop={hitSlop ? JSON.stringify(hitSlop) : undefined} data-accessibility-state={accessibilityState ? JSON.stringify(accessibilityState) : undefined} data-testid={testID}
      tabIndex={isDisabled ? undefined : 0}
      onClick={isDisabled ? undefined : (event) => onPress?.(event)}
      onContextMenu={onLongPress ? (event) => { event.preventDefault(); if (!isDisabled) onLongPress(event); } : undefined}
      onFocus={onFocus} onBlur={onBlur}
      onPointerDown={(event) => { setPressed(true); onPressIn?.(event); }} onPointerUp={(event) => { setPressed(false); onPressOut?.(event); }} onPointerLeave={(event) => { setPressed(false); onPressOut?.(event); }}
      onMouseEnter={onHoverIn ? () => onHoverIn() : undefined} onMouseLeave={onHoverOut ? () => onHoverOut() : undefined}
      style={{ boxSizing: 'border-box', display: 'flex', flexDirection: 'column', alignItems: 'stretch', flexShrink: 0, pointerEvents: 'auto', cursor: isDisabled ? 'default' : 'pointer', outline: 'none', ...rnStyle(resolved) }}>
      {children}
    </div>
  );
});

export const ScrollView = forwardRef(function ScrollView({ children, style, contentContainerStyle, testID, onLayout, horizontal, showsHorizontalScrollIndicator }, ref) {
  const nodeRef = useRef(null);
  // R154: RN ScrollView `horizontal` maps to a real horizontally scrollable row
  // in the test host (the sidebar toolbar uses it for its filter chips).
  useImperativeHandle(ref, () => ({
    scrollTo({ y }) { if (nodeRef.current) nodeRef.current.scrollTop = y ?? 0; },
    scrollToEnd() { if (nodeRef.current) nodeRef.current.scrollTop = nodeRef.current.scrollHeight; },
  }), []);
  useOnLayout(nodeRef, onLayout);
  return (
    <div ref={nodeRef} data-scrollview="true" data-testid={testID} data-horizontal={horizontal ? 'true' : undefined} data-shows-horizontal-scroll-indicator={horizontal ? String(showsHorizontalScrollIndicator !== false) : undefined}
      style={{ boxSizing: 'border-box', display: 'flex', flexDirection: horizontal ? 'row' : 'column', flexGrow: 1, flexShrink: 1, overflowX: horizontal ? 'auto' : undefined, overflowY: horizontal ? 'hidden' : 'auto', pointerEvents: 'auto', ...rnStyle(style) }}>
      <div data-scrollview-content="true" style={{ boxSizing: 'border-box', display: 'flex', flexDirection: horizontal ? 'row' : 'column', flexShrink: 0, ...rnStyle(contentContainerStyle) }}>
        {children}
      </div>
    </div>
  );
});

export function TextInput({ value, defaultValue, onChangeText, placeholder, accessibilityLabel, editable, style, autoFocus, maxLength, onKeyPress, onSubmitEditing, testID }) {
  return (
    <input aria-label={accessibilityLabel} data-testid={testID} placeholder={placeholder} disabled={editable === false} autoFocus={autoFocus} maxLength={maxLength}
      // RN-web TextInput has no browser-default frame or white background: the
      // host theme paints the surrounding surface (needed for faithful dark
      // theme screenshots). Explicit border/background props in style still win.
      style={{ boxSizing: 'border-box', border: 'none', outline: 'none', backgroundColor: 'transparent', ...rnStyle(style) }}
      {...(value !== undefined ? { value } : { defaultValue })}
      onChange={(event) => onChangeText?.(event.target.value)}
      onKeyDown={(event) => { onKeyPress?.({ nativeEvent: { key: event.key } }); if (event.key === 'Enter') onSubmitEditing?.(); }} />
  );
}

export function ActivityIndicator({ size, color }) {
  const pixels = size === 'small' ? 14 : 20;
  return <span data-activity-indicator="true" role="progressbar" style={{ display: 'inline-block', width: pixels, height: pixels, flexShrink: 0, boxSizing: 'border-box', borderRadius: '50%', border: `2px solid ${color ?? 'currentColor'}`, borderRightColor: 'transparent', opacity: 0.9 }} />;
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
/**
 * Visible stand-in for Lucide icons. The real host renders an SVG at the
 * requested pixel size with `stroke="currentColor"`; the test double now draws
 * recognizable vector placeholders at that same box size so screenshots and
 * getBoundingClientRect geometry reflect real icon dimensions instead of a
 * blank inline box.
 */
function IconShape({ name }) {
  switch (name) {
    case 'ChevronDown': return <path d="m6 9 6 6 6-6" />;
    case 'ChevronRight': return <path d="m9 6 6 6-6 6" />;
    case 'ChevronLeft': return <path d="m15 6-6 6 6 6" />;
    case 'Circle': return <circle cx="12" cy="12" r="8.5" />;
    case 'AlertCircle': return <><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5" /><circle cx="12" cy="16.4" r="0.9" fill="currentColor" stroke="none" /></>;
    case 'X': return <path d="M6 6l12 12M18 6 6 18" />;
    case 'Check': return <path d="m5 12 4.5 4.5L19 7" />;
    case 'Clock': return <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>;
    case 'Pin': return <><path d="M12 15v6" /><path d="M9 3h6l-1 6 3 3H7l3-3-1-6Z" /></>;
    case 'PinOff': return <><path d="M12 15v6" /><path d="M9 3h6l-1 6 3 3H7l3-3-1-6Z" /><path d="M4 4l16 16" /></>;
    case 'MoreHorizontal': return <><circle cx="5" cy="12" r="1.7" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1.7" fill="currentColor" stroke="none" /></>;
    // R160 scheduler drawer: monochrome Lucide-style pause/play line icons.
    case 'Pause': return <><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></>;
    case 'Play': return <path d="m8 5 11 7-11 7V5Z" />;
    case 'Search': return <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.6-3.6" /></>;
    case 'Plus': return <path d="M12 5v14M5 12h14" />;
    case 'Copy': return <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5h10" /></>;
    case 'Archive': return <><rect x="3" y="4" width="18" height="4" rx="1" /><path d="M5 8v11h14V8M9 12h6" /></>;
    case 'ExternalLink': return <><path d="M14 4h6v6M20 4l-9 9" /><path d="M19 14v6H4V5h6" /></>;
    case 'GitBranch': return <><circle cx="6" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><circle cx="18" cy="7" r="2" /><path d="M6 7v10M18 9c0 4-6 3-12 5" /></>;
    case 'Pencil': return <><path d="m4 20 4.5-1 10-10-3.5-3.5-10 10L4 20Z" /><path d="m13.5 6.5 3.5 3.5" /></>;
    case 'Trash2': return <><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" /></>;
    default: return <><rect x="4" y="4" width="16" height="16" rx="4" /><path d="M8 12h8" /></>;
  }
}
export function Icon({ name, size, color }) {
  const pixels = size ?? 16;
  return (
    <span data-icon={name} data-icon-size={pixels} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: pixels, height: pixels, flexShrink: 0, color: color ?? 'currentColor', lineHeight: 0 }}>
      <svg width={pixels} height={pixels} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <IconShape name={name} />
      </svg>
    </span>
  );
}
export function ProjectIcon({ project, size, displayName }) {
  const pixels = size ?? 16;
  const label = (displayName ?? project?.id ?? '?').trim();
  const initial = [...(label || '?')][0]?.toUpperCase() ?? '?';
  return (
    <span data-project-icon={label} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: pixels, height: pixels, flexShrink: 0, borderRadius: 4, backgroundColor: '#e4e4e7', color: '#3f3f46', fontSize: Math.max(9, Math.round(pixels * 0.62)), fontWeight: 700, lineHeight: 1 }}>
      {initial}
    </span>
  );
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
export function SettingsRow({ label, hint, children, disabled, testID }) {
  return <div data-testid={testID ?? "settings-row"} role="group" aria-label={label} aria-disabled={disabled || undefined}><span>{label}</span>{hint ? <span>{hint}</span> : null}{children}</div>;
}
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
      style={{ height: '100vh', width: 300, display: 'flex', flexDirection: 'column', boxSizing: 'border-box', borderRight: `1px solid ${controls.frameBorderColor ?? '#d4d4d8'}`, background: controls.frameBackground ?? '#ffffff' }}>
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
