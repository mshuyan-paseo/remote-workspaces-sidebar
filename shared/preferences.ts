import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const hostTreePreferencesSchema = z.object({
  viewMode: z.enum(["host", "status"]).default("host"),
  sort: z.enum(["recent", "name"]).default("recent"),
  direction: z.enum(["desc", "asc"]).default("desc"),
  runningFirst: z.boolean().default(true),
  showBackgroundWorkspaces: z.boolean().default(false),
  collapsedHosts: z.array(z.string()).default([]),
  collapsedProjects: z.array(z.string()).default([]),
  collapsedGroups: z.array(z.string()).default([]),
  textSize: z.enum(["small", "standard", "large", "xlarge", "xxlarge"]).catch("standard").default("standard"),
});

export type HostTreePreferences = z.infer<typeof hostTreePreferencesSchema>;
export type TextSize = HostTreePreferences["textSize"];

/**
 * Body text size per option. "standard" matches Paseo's default UI base size
 * (14). The plugin SDK does not expose the app's font-size setting, so the
 * sidebar keeps its own per-device choice.
 */
export const TEXT_SIZE_OPTIONS: readonly { value: TextSize; label: string; base: number }[] = [
  { value: "small", label: "小（13）", base: 13 },
  { value: "standard", label: "标准（14，与 Paseo 默认一致）", base: 14 },
  { value: "large", label: "大（16）", base: 16 },
  { value: "xlarge", label: "特大（18）", base: 18 },
  { value: "xxlarge", label: "超大（20）", base: 20 },
];

/** Layout sizes in the view were designed for a 13px body; scale relative to that. */
const DESIGN_BASE = 13;

export function textScaleFor(size: TextSize): number {
  return (TEXT_SIZE_OPTIONS.find((option) => option.value === size)?.base ?? 14) / DESIGN_BASE;
}

export const defaultHostTreePreferences = (): HostTreePreferences =>
  hostTreePreferencesSchema.parse({});

export const hostTreePreferences = defineSettings({
  id: "host-tree-view",
  scope: "device",
  version: 1,
  schema: hostTreePreferencesSchema,
});

export type PreferenceChange =
  | { type: "viewMode"; value: HostTreePreferences["viewMode"] }
  | { type: "sort"; value: HostTreePreferences["sort"] }
  | { type: "direction"; value: HostTreePreferences["direction"] }
  | { type: "runningFirst"; value: boolean }
  | { type: "showBackgroundWorkspaces"; value: boolean }
  | { type: "textSize"; value: TextSize }
  | { type: "toggleHost"; hostId: string }
  | { type: "toggleProject"; projectKey: string }
  | { type: "toggleGroup"; groupKey: string }
  | { type: "setAllCollapsed"; hostIds: readonly string[]; projectKeys: readonly string[]; collapsed: boolean }
  | { type: "setAllGroupsCollapsed"; groupKeys: readonly string[]; collapsed: boolean };

export function toggleKey(list: readonly string[], key: string): string[] {
  const next = new Set(list);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return [...next];
}

/** Keys that still have a matching host, project, or status group. */
export interface CollapseKeyScope {
  hostIds: Iterable<string>;
  projectKeys: Iterable<string>;
  groupKeys: Iterable<string>;
}

/**
 * Drops collapse keys whose host, project, or group no longer exists. Keys
 * only ever grow while toggling, so a removed host or project would otherwise
 * stay in the document until "expand all". An unchanged document is returned
 * as-is so callers can skip a redundant save.
 */
export function pruneCollapsedKeys(
  values: HostTreePreferences,
  scope: CollapseKeyScope,
): HostTreePreferences {
  const keepKnown = (list: readonly string[], known: ReadonlySet<string>): string[] => {
    const kept = list.filter((key) => known.has(key));
    return kept.length === list.length ? [...list] : kept;
  };
  const collapsedHosts = keepKnown(values.collapsedHosts, new Set(scope.hostIds));
  const collapsedProjects = keepKnown(values.collapsedProjects, new Set(scope.projectKeys));
  const collapsedGroups = keepKnown(values.collapsedGroups, new Set(scope.groupKeys));
  if (
    collapsedHosts.length === values.collapsedHosts.length &&
    collapsedProjects.length === values.collapsedProjects.length &&
    collapsedGroups.length === values.collapsedGroups.length &&
    collapsedHosts.every((key, index) => key === values.collapsedHosts[index]) &&
    collapsedProjects.every((key, index) => key === values.collapsedProjects[index]) &&
    collapsedGroups.every((key, index) => key === values.collapsedGroups[index])
  ) {
    return values;
  }
  return { ...values, collapsedHosts, collapsedProjects, collapsedGroups };
}

export function applyPreferenceChange(
  current: HostTreePreferences,
  change: PreferenceChange,
): HostTreePreferences {
  switch (change.type) {
    case "viewMode":
      return current.viewMode === change.value ? current : { ...current, viewMode: change.value };
    case "sort": {
      if (current.sort === change.value) {
        return { ...current, direction: current.direction === "desc" ? "asc" : "desc" };
      }
      return {
        ...current,
        sort: change.value,
        direction: change.value === "name" ? "asc" : "desc",
      };
    }
    case "direction":
      return current.direction === change.value ? current : { ...current, direction: change.value };
    case "runningFirst":
      return current.runningFirst === change.value
        ? current
        : { ...current, runningFirst: change.value };
    case "showBackgroundWorkspaces":
      return current.showBackgroundWorkspaces === change.value
        ? current
        : { ...current, showBackgroundWorkspaces: change.value };
    case "textSize":
      return current.textSize === change.value ? current : { ...current, textSize: change.value };
    case "toggleHost":
      return { ...current, collapsedHosts: toggleKey(current.collapsedHosts, change.hostId) };
    case "toggleProject":
      return { ...current, collapsedProjects: toggleKey(current.collapsedProjects, change.projectKey) };
    case "toggleGroup":
      return { ...current, collapsedGroups: toggleKey(current.collapsedGroups, change.groupKey) };
    case "setAllCollapsed":
      return change.collapsed
        ? {
            ...current,
            collapsedHosts: [...new Set(change.hostIds)],
            collapsedProjects: [...new Set(change.projectKeys)],
          }
        : { ...current, collapsedHosts: [], collapsedProjects: [] };
    case "setAllGroupsCollapsed":
      return change.collapsed
        ? { ...current, collapsedGroups: [...new Set(change.groupKeys)] }
        : { ...current, collapsedGroups: [] };
  }
}
