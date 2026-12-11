/**
 * Authoritative "project list loaded" readiness for collapse-key pruning.
 *
 * The Paseo 0.20.3 SDK exposes no passive per-host "projects loaded" flag:
 * `useProjects()` yields only refs and `useHosts()` only status. A host that
 * genuinely has zero projects therefore never produces a ref, so the ref-only
 * readiness rule (v0.7.3) never marks it ready and its deleted projects'
 * collapse keys linger forever (R4 C5).
 *
 * This tracker obtains an authoritative signal actively: for an online host
 * whose project store is empty, it issues one `projects.list()` probe (via the
 * injected `probe`, wired to `getPaseoClient(serverId).projects.list()` in the
 * view). A resolved EMPTY list proves the daemon answered with zero projects,
 * which counts as "loaded" and makes the host ready for pruning. A non-empty
 * answer does not confirm readiness (the app store may still be applying its
 * own list); readiness then comes from refs as before. A rejected probe, or an
 * absent API, confirms nothing and keys are conservatively kept.
 *
 * State model: fix-r4-20261211/design/remote-workspaces-sidebar.md §2.
 * Per-host session state object identity is the generation token (C3): a probe
 * result is applied only when its captured state object is still the current
 * one for that host. Going offline / leaving the directory ends the session
 * (state deleted); dispose() clears every session, so any probe still in flight
 * is discarded by the identity guard. The tracker is reusable: a later observe()
 * begins fresh sessions (this keeps it working across a React StrictMode
 * simulated unmount/remount, while a real unmount simply never observes again).
 * At most one probe is in flight per host, and each "store empty" episode
 * attempts at most once, so a failing host is never probed in a storm
 * (C2: cancellation is not a failure).
 *
 * Pure TypeScript: no DOM, React Native, or Paseo imports, so the same module
 * runs inside the React Native client bundle and under `node --test`.
 */

export interface ReadinessHost {
  readonly serverId: string;
  readonly status: string;
}

export interface ReadinessProjectRef {
  readonly hostId: string;
}

export interface ProjectListReadinessOptions {
  /**
   * Issues one project-list request against an online host and resolves with
   * the number of projects the daemon answered (0 = authoritatively empty).
   * May reject, or throw synchronously (host offline / connection changed /
   * API unavailable); both confirm nothing.
   */
  probe: (serverId: string) => Promise<number>;
  /** Called when a host becomes confirmed-empty, so the view can rebuild its prune scope. */
  onUpdate?: () => void;
}

export interface ProjectListReadiness {
  /** Feeds the latest host directory and project refs; drives sessions and probes. Idempotent per frame. */
  observe(hosts: readonly ReadinessHost[], projects: readonly ReadinessProjectRef[]): void;
  /** Online hosts whose empty project list was authoritatively confirmed this session. */
  confirmedEmptyHostIds(): ReadonlySet<string>;
  /**
   * Ends every session; late probe results are discarded. The tracker stays
   * usable: a later observe() begins fresh sessions (StrictMode remount).
   */
  dispose(): void;
}

interface HostState {
  /** A probe is in flight for this host (at most one). */
  inFlight: boolean;
  /** The current store-empty episode already attempted a probe (no retry on failure). */
  attempted: boolean;
  /** An authoritative empty answer was received and the store has stayed empty since. */
  emptyConfirmed: boolean;
  /** The store had refs for this host on the previous observe (detects non-empty -> empty edges). */
  hadRefs: boolean;
}

export function createProjectListReadiness(options: ProjectListReadinessOptions): ProjectListReadiness {
  const states = new Map<string, HostState>();

  const settle = (serverId: string, state: HostState, count: number | null): void => {
    // Generation guard: discard late results from an ended/replaced session or
    // after dispose(). Clearing the map (offline, directory removal, dispose)
    // makes the captured state object stale, so identity alone is sufficient.
    if (states.get(serverId) !== state) return;
    state.inFlight = false;
    // Confirm only while the store is still empty: if refs arrived mid-flight
    // (hadRefs), readiness comes from those refs, and an empty answer computed
    // before they arrived must not mark a non-empty store confirmed-empty.
    if (count === 0 && !state.emptyConfirmed && !state.hadRefs) {
      state.emptyConfirmed = true;
      options.onUpdate?.();
    }
    // count > 0: wait for refs (readiness via refs). count === null (rejected):
    // attempted stays true, so this episode does not retry.
  };

  const startProbe = (serverId: string, state: HostState): void => {
    state.inFlight = true;
    state.attempted = true;
    let promise: Promise<number>;
    try {
      promise = options.probe(serverId);
    } catch {
      // Synchronous throw (offline / connection changed / API absent): no confirmation.
      state.inFlight = false;
      return;
    }
    promise.then(
      (count) => settle(serverId, state, count),
      () => settle(serverId, state, null),
    );
  };

  return {
    observe(hosts, projects) {
      const refHosts = new Set<string>();
      for (const project of projects) refHosts.add(project.hostId);
      const onlineIds = new Set<string>();
      for (const host of hosts) if (host.status === "online") onlineIds.add(host.serverId);
      // End sessions for hosts that went offline or left the directory; their
      // in-flight probes' late results are discarded by the identity guard.
      for (const id of [...states.keys()]) if (!onlineIds.has(id)) states.delete(id);

      for (const host of hosts) {
        if (host.status !== "online") continue;
        let state = states.get(host.serverId);
        if (!state) {
          state = { inFlight: false, attempted: false, emptyConfirmed: false, hadRefs: false };
          states.set(host.serverId, state);
        }
        if (refHosts.has(host.serverId)) {
          // Refs arrived: readiness comes from refs; invalidate any prior empty
          // confirmation and arm a fresh probe for the next time the store empties.
          state.hadRefs = true;
          state.attempted = false;
          state.emptyConfirmed = false;
          continue;
        }
        if (state.hadRefs) {
          // Non-empty -> empty edge: a new episode, re-probe.
          state.hadRefs = false;
          state.attempted = false;
          state.emptyConfirmed = false;
        }
        if (!state.inFlight && !state.attempted && !state.emptyConfirmed) {
          startProbe(host.serverId, state);
        }
      }
    },
    confirmedEmptyHostIds() {
      const confirmed = new Set<string>();
      for (const [id, state] of states) if (state.emptyConfirmed) confirmed.add(id);
      return confirmed;
    },
    dispose() {
      // End every session; in-flight probes settle into the identity guard and
      // are discarded. No permanent poison: a later observe() (React StrictMode
      // simulated remount reusing the same instance) begins fresh sessions.
      states.clear();
    },
  };
}