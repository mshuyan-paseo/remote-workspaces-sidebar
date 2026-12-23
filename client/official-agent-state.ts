/**
 * R160 addendum 4 — one official state source for every sidebar session row.
 *
 * Status comes only from `@getpaseo/protocol/agent-state-bucket`'s
 * `deriveAgentStateBucket`. The complete `PaseoAgent` snapshots are obtained
 * from each online host's public `getPaseoClient(serverId).agents.list(...)`
 * subscription (one per host, first page subscribed + remaining pages
 * followed by cursor, incremental `agent_update` upserts/removes afterwards).
 * No polling and no per-agent refresh.
 *
 * No React / DOM / Paseo runtime import: the directory is plain TypeScript and
 * unit-testable with a fake public agents API.
 */
import {
  deriveAgentStateBucket,
  type AgentStateBucketInput,
  type WorkspaceStateBucket,
} from "@getpaseo/protocol/agent-state-bucket";

export type OfficialAgentStateBucket = WorkspaceStateBucket;

export interface OfficialAgentBackgroundWork {
  readonly count: number;
  readonly runningCount?: number;
  readonly heartbeatCount?: number;
}

/** Structural subset of the public complete `PaseoAgent` payload used for status. */
export interface OfficialAgentSnapshot {
  readonly id: string;
  readonly status: string;
  readonly updatedAt?: string | null;
  readonly waitingOn?: number | null;
  readonly pendingPermissions?: readonly unknown[] | null;
  /** Not present on today's payload (pendingPermissions is); tolerated if a host supplies it. */
  readonly pendingPermissionCount?: number | null;
  readonly requiresAttention?: boolean | null;
  readonly attentionReason?: string | null;
  readonly backgroundWork?: OfficialAgentBackgroundWork | null;
  readonly background?: boolean;
  readonly archivedAt?: string | null;
}

/** Structural subset of `PluginAgentSnapshot` used before complete data arrives. */
export interface ReducedSessionStateFields {
  readonly status: string;
  readonly requiresAttention: boolean;
  readonly attentionReason: string | null;
  readonly backgroundWork: { readonly count: number };
}

export interface OfficialAgentListEntry {
  readonly agent: OfficialAgentSnapshot;
}

export interface OfficialAgentPageInfo {
  readonly nextCursor?: string | null;
  readonly prevCursor?: string | null;
  readonly hasMore?: boolean;
  readonly totalCount?: number;
}

export interface OfficialAgentSubscriptionSnapshot {
  readonly entries?: readonly OfficialAgentListEntry[];
  readonly pageInfo?: OfficialAgentPageInfo;
  readonly subscriptionId?: string;
}

export interface OfficialAgentUpdatePayload {
  readonly kind?: string;
  readonly agent?: OfficialAgentSnapshot | null;
  readonly agentId?: string | null;
  readonly subscriptionId?: string;
}

export interface OfficialAgentSubscriptionMessage {
  readonly type?: string;
  readonly payload?: OfficialAgentUpdatePayload | null;
}

export interface OfficialAgentSubscriptionObserver {
  snapshot(snapshot: OfficialAgentSubscriptionSnapshot): void;
  update(message: OfficialAgentSubscriptionMessage): void;
  error?(error: unknown): void;
}

/** Public `OwnedSubscription<FetchAgentsPayload>` surface used by the directory. */
export interface OfficialAgentSubscription {
  readonly subscriptionId?: string | null;
  subscribe(observer: OfficialAgentSubscriptionObserver): () => void;
  release(): Promise<void>;
}

export interface OfficialAgentListResult {
  readonly entries?: readonly OfficialAgentListEntry[];
  readonly pageInfo?: OfficialAgentPageInfo;
  readonly subscriptionId?: string | null;
  readonly subscription?: OfficialAgentSubscription;
}

export interface OfficialAgentListOptions {
  readonly includeBackground?: boolean;
  readonly filter?: { readonly includeArchived?: boolean; readonly includeBackground?: boolean };
  readonly page?: { readonly limit?: number; readonly cursor?: string };
  readonly subscribe?: Record<string, never>;
}

/** The public plugin `getPaseoClient(serverId)` exposes this shape at `agents.list`. */
export interface OfficialAgentsClient {
  readonly agents: {
    list(options?: OfficialAgentListOptions): Promise<OfficialAgentListResult>;
  };
}

/** Same host-qualified key formula as `sessionKey(hostId, id)` (re-exported there). */
export function agentStateKey(hostId: string, agentId: string): string {
  return `${hostId}\u0000${agentId}`;
}

function lifecycleStatus(raw: string): AgentStateBucketInput["status"] {
  return raw as AgentStateBucketInput["status"];
}

function attentionReason(raw: string | null | undefined): AgentStateBucketInput["attentionReason"] {
  return raw as AgentStateBucketInput["attentionReason"];
}

function pendingPermissionCountOf(snapshot: OfficialAgentSnapshot): number {
  if (typeof snapshot.pendingPermissionCount === "number" && Number.isFinite(snapshot.pendingPermissionCount)) {
    return Math.max(0, Math.trunc(snapshot.pendingPermissionCount));
  }
  return Array.isArray(snapshot.pendingPermissions) ? snapshot.pendingPermissions.length : 0;
}

/** Official derivation from one complete PaseoAgent snapshot. */
export function deriveOfficialAgentBucket(snapshot: OfficialAgentSnapshot): OfficialAgentStateBucket {
  return deriveAgentStateBucket({
    status: lifecycleStatus(snapshot.status),
    pendingPermissionCount: pendingPermissionCountOf(snapshot),
    requiresAttention: snapshot.requiresAttention === true,
    attentionReason: attentionReason(snapshot.attentionReason),
    backgroundWork: snapshot.backgroundWork ?? null,
    waitingOn: typeof snapshot.waitingOn === "number" ? snapshot.waitingOn : snapshot.waitingOn ?? null,
  });
}

/**
 * Same official function with only the reduced fields available before the
 * complete snapshot arrives (no waitingOn / pending permission count known).
 */
export function deriveReducedSessionBucket(session: ReducedSessionStateFields): OfficialAgentStateBucket {
  return deriveAgentStateBucket({
    status: lifecycleStatus(session.status),
    requiresAttention: session.requiresAttention === true,
    attentionReason: attentionReason(session.attentionReason),
    backgroundWork: session.backgroundWork ?? null,
  });
}

function updatedAtMs(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export interface OfficialAgentStateDirectoryOptions {
  readonly getClient: (serverId: string) => OfficialAgentsClient;
  readonly pageLimit?: number;
  readonly onChange?: () => void;
}

interface HostConnection {
  readonly hostId: string;
  generation: number;
  stopped: boolean;
  unsubscribe: (() => void) | null;
  subscription: OfficialAgentSubscription | null;
}

const DEFAULT_PAGE_LIMIT = 200;

/**
 * One subscription per online host; complete snapshots keyed hostId+agentId.
 * - first page: `agents.list({includeBackground:true, filter:{includeArchived:false, includeBackground:true}, page:{limit}, subscribe:{}})`
 * - remaining pages: same query with `page.cursor=nextCursor` until `hasMore` is false
 * - live: subscription `agent_update` upsert (complete agent) / remove (agentId)
 * - offline host / unmount: unsubscribe + release, retaining last known states for cached rows
 * - reconnect (host listed online again): fresh subscription rebuilt from page one.
 */
export class OfficialAgentStateDirectory {
  private readonly getClient: (serverId: string) => OfficialAgentsClient;
  private readonly pageLimit: number;
  private readonly onChange: (() => void) | undefined;
  private readonly listeners = new Set<() => void>();
  private readonly hosts = new Map<string, HostConnection>();
  private readonly fullStates = new Map<string, OfficialAgentSnapshot>();
  private disposed = false;

  constructor(options: OfficialAgentStateDirectoryOptions) {
    this.getClient = options.getClient;
    this.pageLimit = options.pageLimit ?? DEFAULT_PAGE_LIMIT;
    this.onChange = options.onChange;
  }

  /** Last known complete snapshots, keyed `agentStateKey(hostId, agentId)`. */
  get states(): ReadonlyMap<string, OfficialAgentSnapshot> {
    return this.fullStates;
  }

  /** True while a live subscription is held for this online host (diagnostics/tests). */
  hasSubscription(hostId: string): boolean {
    return this.hosts.has(hostId) && !this.hosts.get(hostId)!.stopped;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    this.onChange?.();
    for (const listener of [...this.listeners]) listener();
  }

  private isCurrent(connection: HostConnection, generation: number): boolean {
    return !this.disposed && !connection.stopped && connection.generation === generation && this.hosts.get(connection.hostId) === connection;
  }

  /** Adds subscriptions for newly online hosts, releases hosts that are no longer online. */
  setOnlineHosts(hostIds: readonly string[]): void {
    if (this.disposed) return;
    const desired = new Set(hostIds.filter((id) => typeof id === "string" && id.length > 0));
    for (const connection of [...this.hosts.values()]) {
      if (!desired.has(connection.hostId)) this.stopConnection(connection);
    }
    for (const hostId of desired) {
      if (this.hosts.has(hostId)) continue;
      const connection: HostConnection = {
        hostId,
        generation: 0,
        stopped: false,
        unsubscribe: null,
        subscription: null,
      };
      this.hosts.set(hostId, connection);
      void this.startConnection(connection);
    }
  }

  private stopConnection(connection: HostConnection): void {
    if (connection.stopped) return;
    connection.stopped = true;
    connection.generation += 1;
    const unsubscribe = connection.unsubscribe;
    connection.unsubscribe = null;
    if (unsubscribe) {
      try {
        unsubscribe();
      } catch {
        // A failed observer unsubscribe must not keep the host or its channel alive.
      }
    }
    const subscription = connection.subscription;
    connection.subscription = null;
    if (subscription) {
      try {
        const released = subscription.release();
        if (released && typeof released.catch === "function") released.catch(() => undefined);
      } catch {
        // Release is best effort on an already-broken transport.
      }
    }
    if (this.hosts.get(connection.hostId) === connection) this.hosts.delete(connection.hostId);
    if (this.onChange) this.onChange();
  }

  private listOptions(subscribe: boolean, cursor?: string): OfficialAgentListOptions {
    return {
      includeBackground: true,
      filter: { includeArchived: false, includeBackground: true },
      page: cursor ? { limit: this.pageLimit, cursor } : { limit: this.pageLimit },
      ...(subscribe ? { subscribe: {} } : {}),
    };
  }

  private async startConnection(connection: HostConnection): Promise<void> {
    const generation = (connection.generation += 1);
    const hostId = connection.hostId;
    try {
      const client = this.getClient(hostId);
      const first = await client.agents.list(this.listOptions(true));
      if (!this.isCurrent(connection, generation)) {
        if (first.subscription) void first.subscription.release().catch(() => undefined);
        return;
      }
      const subscription = first.subscription;
      if (!subscription) throw new Error(`agents.list subscription missing for ${hostId}`);
      connection.subscription = subscription;
      connection.unsubscribe = subscription.subscribe({
        snapshot: (snapshot) => {
          if (!this.isCurrent(connection, generation)) return;
          this.applyEntries(hostId, snapshot.entries ?? first.entries ?? []);
        },
        update: (message) => {
          if (!this.isCurrent(connection, generation)) return;
          this.applyUpdate(hostId, message);
        },
        error: () => {
          if (this.isCurrent(connection, generation)) this.stopConnection(connection);
        },
      });
      let pageInfo = first.pageInfo;
      let pages = 1;
      const maxPages = 10000;
      while (pageInfo?.hasMore && pageInfo.nextCursor && pages < maxPages) {
        const page = await client.agents.list(this.listOptions(false, pageInfo.nextCursor));
        if (!this.isCurrent(connection, generation)) return;
        this.applyEntries(hostId, page.entries ?? []);
        pageInfo = page.pageInfo;
        pages += 1;
      }
    } catch {
      if (this.isCurrent(connection, generation)) this.stopConnection(connection);
    }
  }

  private upsert(hostId: string, agent: OfficialAgentSnapshot): boolean {
    if (!agent || typeof agent.id !== "string" || !agent.id) return false;
    const key = agentStateKey(hostId, agent.id);
    const previous = this.fullStates.get(key);
    if (previous) {
      const incomingMs = updatedAtMs(agent.updatedAt);
      const previousMs = updatedAtMs(previous.updatedAt);
      if (incomingMs > 0 && previousMs > 0 && incomingMs < previousMs) return false;
    }
    this.fullStates.set(key, agent);
    return true;
  }

  private applyEntries(hostId: string, entries: readonly OfficialAgentListEntry[]): void {
    let changed = false;
    for (const entry of entries) {
      if (entry && entry.agent && this.upsert(hostId, entry.agent)) changed = true;
    }
    if (changed) this.notify();
  }

  private applyUpdate(hostId: string, message: OfficialAgentSubscriptionMessage): void {
    if (!message || message.type !== "agent_update") return;
    const payload = message.payload;
    if (!payload || typeof payload !== "object") return;
    if (payload.kind === "upsert" && payload.agent) {
      if (this.upsert(hostId, payload.agent)) this.notify();
      return;
    }
    if (payload.kind === "remove" && typeof payload.agentId === "string" && payload.agentId) {
      if (this.fullStates.delete(agentStateKey(hostId, payload.agentId))) this.notify();
    }
  }

  /** Releases every subscription (component unmount). Last known snapshots are dropped with the instance. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const connection of [...this.hosts.values()]) this.stopConnection(connection);
    this.hosts.clear();
    this.fullStates.clear();
    this.listeners.clear();
  }
}
