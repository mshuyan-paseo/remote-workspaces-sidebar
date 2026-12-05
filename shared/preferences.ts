import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const hostTreePreferencesSchema = z.object({
  viewMode: z.enum(["host", "status"]).default("host"),
  sort: z.enum(["recent", "name"]).default("recent"),
  direction: z.enum(["desc", "asc"]).default("desc"),
  runningFirst: z.boolean().default(true),
  collapsedHosts: z.array(z.string()).default([]),
  collapsedProjects: z.array(z.string()).default([]),
  collapsedGroups: z.array(z.string()).default([]),
});

export type HostTreePreferences = z.infer<typeof hostTreePreferencesSchema>;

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
