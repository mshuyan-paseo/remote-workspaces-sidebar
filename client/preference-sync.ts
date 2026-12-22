/**
 * Serializes preference saves so quick successive changes never lose one.
 *
 * `useSettings().save(values, revision)` writes a whole document against the
 * revision currently displayed and only answers `true` / `false`. Two changes
 * that arrive within one save round trip would both be computed from the same
 * stale `values` and `revision`: the second save is either rejected (and the
 * rejection was dropped) or overwrites the first change.
 *
 * The controller keeps one optimistic local document as the immediate source
 * for the view, queues every change, and saves one batch at a time. While a
 * save is in flight, later changes only update the local document; once the
 * save settles, the queued changes are merged into the next batch, which is
 * written against the revision the host published after the previous save.
 * A rejected save is retried once on top of the newer document (so another
 * writer's change is merged rather than overwritten); a second rejection
 * reverts to the host's document and reports a conflict.
 *
 * The replay applies the rejected batch AND every change queued while that save
 * was in flight, in submission order: those later changes are re-queued for the
 * next batch, so rebuilding the local document from the batch alone would drop
 * them from the next saved document and lose them silently (RWS-R46-01).
 *
 * Pure TypeScript: no DOM, React Native, or Paseo imports, so the same module
 * runs inside the React Native client bundle and under `node --test`.
 */

import {
  type HostTreePreferences,
  type PreferenceChange,
  applyPreferenceChange,
  defaultHostTreePreferences,
} from "../shared/preferences.ts";

export interface PreferenceSettingsSnapshot {
  readonly values: HostTreePreferences;
  readonly revision: string;
}

export interface PreferenceSyncOptions {
  /** The host's current settings document, or `null` while it is not ready. */
  getSettings: () => PreferenceSettingsSnapshot | null;
  /** Persists a whole document against a revision; resolves to whether it was stored. */
  save: (values: HostTreePreferences, revision: string) => Promise<boolean>;
  /** Called whenever the document the view should display changes. */
  onChange: (values: HostTreePreferences) => void;
  /** Called after a save was rejected twice: the local changes were rolled back. */
  onConflict: () => void;
  /** Applied to every document right before it is saved, e.g. to drop stale keys. */
  transform?: (values: HostTreePreferences) => HostTreePreferences;
  /** Yields once so the host can publish a finished save; injectable for tests. */
  settle?: () => Promise<void>;
}

export interface PreferenceSync {
  /** Applies a change locally and schedules its save. Ignored while settings are unavailable. */
  submit(change: PreferenceChange): void;
  /**
   * Adopts the settings the host currently publishes. Called whenever the hook
   * reports new settings. While a save is in flight the flush loop owns
   * settlement, so this is a no-op. When changes are stranded (the flush loop
   * broke because settings went unavailable and they have since recovered),
   * this resumes the flush instead of adopting the host document — the local
   * values are ahead of the host, and "settings recovered" is the explicit
   * event that drains the backlog (C6). Only an idle, empty queue adopts.
   */
  sync(): void;
  /** The document to display. */
  getValues(): HostTreePreferences;
  /** Whether a save is in flight or changes are still queued. */
  isPending(): boolean;
}

function defaultSettle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function sameList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((key, index) => key === right[index]);
}

function sameDocument(left: HostTreePreferences, right: HostTreePreferences): boolean {
  return (
    left.viewMode === right.viewMode &&
    left.sort === right.sort &&
    left.direction === right.direction &&
    left.runningFirst === right.runningFirst &&
    left.showBackgroundWorkspaces === right.showBackgroundWorkspaces &&
    left.textSize === right.textSize &&
    sameList(left.collapsedHosts, right.collapsedHosts) &&
    sameList(left.collapsedProjects, right.collapsedProjects) &&
    sameList(left.collapsedGroups, right.collapsedGroups)
  );
}

export function createPreferenceSync(options: PreferenceSyncOptions): PreferenceSync {
  const settle = options.settle ?? defaultSettle;
  const initial = options.getSettings();
  let values: HostTreePreferences = initial?.values ?? defaultHostTreePreferences();
  let revision: string | null = initial?.revision ?? null;
  let unsaved: PreferenceChange[] = [];
  let inFlight = false;
  let started = initial !== null;

  const publish = (): void => options.onChange(values);

  const flush = async (): Promise<void> => {
    if (inFlight) return;
    inFlight = true;
    try {
      let rejections = 0;
      while (unsaved.length > 0) {
        const settings = options.getSettings();
        if (!settings) break;
        const baseRevision = revision ?? settings.revision;
        const batch = unsaved;
        unsaved = [];
        const document = options.transform ? options.transform(values) : values;
        const stored = await options.save(document, baseRevision);
        if (stored) {
          rejections = 0;
          // The host publishes the new revision after a successful save; pick
          // it up so the next batch is written against it instead of the
          // revision this batch consumed.
          await settle();
          const latest = options.getSettings();
          if (latest && latest.revision !== baseRevision) revision = latest.revision;
          continue;
        }

        const latest = options.getSettings();
        const hostMovedOn = latest !== null && latest.revision !== baseRevision;
        if (latest && hostMovedOn && rejections < 1) {
          // Another writer changed the document: replay this batch on top of
          // its version rather than overwriting it.
          rejections += 1;
          revision = latest.revision;
          // RWS-R46-01: changes submitted while the rejected save was in flight
          // are re-queued below, so they must be applied here too — otherwise the
          // next `transform(values)` document omits them and they are lost from
          // both the view and the store with no conflict reported. Replaying
          // `[...batch, ...unsaved]` keeps submission order (the batch was
          // submitted first) and applies each change exactly once, because the
          // reduction starts from the host document, which carries none of them.
          values = [...batch, ...unsaved].reduce(applyPreferenceChange, latest.values);
          publish();
          unsaved = [...batch, ...unsaved];
          continue;
        }

        // Rejected again (or nothing to merge with): fall back to the host's
        // document and tell the user their change was not stored.
        unsaved = [];
        if (latest) {
          values = latest.values;
          revision = latest.revision;
        }
        publish();
        options.onConflict();
      }
    } finally {
      inFlight = false;
    }
  };

  return {
    submit(change) {
      if (!started) {
        const settings = options.getSettings();
        if (!settings) return;
        started = true;
        if (revision === null) {
          values = settings.values;
          revision = settings.revision;
        }
      }
      values = applyPreferenceChange(values, change);
      unsaved.push(change);
      publish();
      void flush();
    },
    sync() {
      const settings = options.getSettings();
      if (!settings) return;
      // The in-flight flush loop is the sole settler; never race it.
      if (inFlight) return;
      if (unsaved.length > 0) {
        // Stranded backlog: the loop broke when settings went unavailable.
        // Settings are ready again, so resume saving rather than adopting the
        // host document (which is behind the optimistic local one). A host
        // that moved on during the outage is reconciled by the loop's existing
        // reject-and-replay merge, not by overwriting local changes here.
        void flush();
        return;
      }
      if (started && revision === settings.revision && sameDocument(values, settings.values)) return;
      started = true;
      values = settings.values;
      revision = settings.revision;
      publish();
    },
    getValues() {
      return values;
    },
    isPending() {
      return inFlight || unsaved.length > 0;
    },
  };
}
