import { useEffect, useMemo, type ComponentType } from "react";
import { Platform, View } from "react-native";
import * as hostUi from "@getpaseo/plugin/client/ui";
import type { Preferences } from "../shared/preferences";
import type { HostNode, ProjectNode } from "./types";
import { mountNativeListSizing } from "./web";

interface Placement {
  serverId: string;
  projectId?: string;
  workspaceId: string;
  workspaceKey: string;
}
interface NativeProject {
  viewKey: string;
  projectName: string;
  hosts: { serverId: string; projectId: string }[];
  workspaces: Placement[];
  [key: string]: unknown;
}
export interface NativeSidebarBridge {
  embedded?: boolean;
  List: ComponentType<Record<string, unknown>>;
  useDirectory(options: { hostFilters: string[] }): {
    projects: NativeProject[];
    workspacePlacements: Placement[];
  };
  useEntries(placements: Placement[]): ReadonlyMap<string, unknown>;
  resolveIconTargets(projects: NativeProject[]): unknown[];
}

const publicUi = hostUi as unknown as {
  NativeSidebarWorkspaceList?: NativeSidebarBridge["List"];
  useNativeSidebarDirectory?: NativeSidebarBridge["useDirectory"];
  useNativeSidebarEntries?: NativeSidebarBridge["useEntries"];
  resolveNativeSidebarProjectIconTargets?: NativeSidebarBridge["resolveIconTargets"];
  useSidebarWorkspaceListReplacement?: (enabled: boolean) => void;
};

export const supportsNativeSidebarReplacement =
  typeof publicUi.useSidebarWorkspaceListReplacement === "function";

/** New clients can replace the built-in body on iOS, Android and web through one hook. */
export function useNativeSidebarReplacement(enabled: boolean): void {
  publicUi.useSidebarWorkspaceListReplacement?.(enabled);
}

/** Paseo Desktop/web 0.12.0. Import app-owned rows and models, never copy their display rules.
 * Unknown bundles fail closed at the bridge and retain the normal plugin fallback.
 * Metro ids are version-specific; no app bundle or application binary is changed.
 */
export function getNativeSidebarBridge(): NativeSidebarBridge | null {
  if (
    publicUi.NativeSidebarWorkspaceList &&
    publicUi.useNativeSidebarDirectory &&
    publicUi.useNativeSidebarEntries &&
    publicUi.resolveNativeSidebarProjectIconTargets
  )
    return {
      List: publicUi.NativeSidebarWorkspaceList,
      useDirectory: publicUi.useNativeSidebarDirectory,
      useEntries: publicUi.useNativeSidebarEntries,
      resolveIconTargets: publicUi.resolveNativeSidebarProjectIconTargets,
      embedded: true,
    };
  if (Platform.OS !== "web") return null;
  const require = (
    globalThis as typeof globalThis & { __r?: (id: number) => Record<string, unknown> }
  ).__r;
  if (!require) return null;
  try {
    const list = require(4509).SidebarWorkspaceList;
    const directory = require(4437).useSidebarWorkspacesList;
    const entries = require(4439).useSidebarWorkspaceEntries;
    const icons = require(4445).resolveSidebarProjectIconTargets;
    if (
      typeof list !== "function" ||
      typeof directory !== "function" ||
      typeof entries !== "function" ||
      typeof icons !== "function"
    )
      return null;
    return {
      List: list,
      useDirectory: directory,
      useEntries: entries,
      resolveIconTargets: icons,
    } as NativeSidebarBridge;
  } catch {
    return null;
  }
}

export function projectNativeGroups(
  projects: NativeProject[],
  hostId: string,
  visible: ProjectNode[],
): NativeProject[] {
  return visible.flatMap((project) => {
    const original = projects.find((entry) =>
      entry.hosts.some((host) => host.serverId === hostId && host.projectId === project.id),
    );
    if (!original) return [];
    const rows = new Map(
      original.workspaces
        .filter((row) => row.serverId === hostId)
        .map((row) => [row.workspaceId, row]),
    );
    return [
      {
        ...original,
        hosts: original.hosts.filter(
          (host) => host.serverId === hostId && host.projectId === project.id,
        ),
        workspaces: project.workspaces.flatMap((workspace) => {
          const row = rows.get(workspace.id);
          return row ? [row] : [];
        }),
      },
    ];
  });
}

export function NativeHostProjects({
  bridge,
  host,
  preferences,
  searching,
  onToggle,
}: {
  bridge: NativeSidebarBridge;
  host: HostNode;
  preferences: Preferences;
  searching: boolean;
  onToggle(project: ProjectNode): void;
}) {
  const directory = bridge.useDirectory({ hostFilters: [] });
  const entries = bridge.useEntries(directory.workspacePlacements);
  const iconTargets = useMemo(
    () => bridge.resolveIconTargets(directory.projects),
    [bridge, directory.projects],
  );
  const groups = useMemo(
    () => projectNativeGroups(directory.projects, host.host.serverId, host.projects),
    [directory.projects, host.host.serverId, host.projects],
  );
  const collapsed = useMemo(
    () =>
      new Set(
        groups
          .filter(
            (group) =>
              !searching &&
              host.projects.some(
                (project) =>
                  preferences.collapsed.includes(project.key) &&
                  group.hosts.some((placement) => placement.projectId === project.id),
              ),
          )
          .map((group) => group.viewKey),
      ),
    [groups, host.projects, preferences.collapsed, searching],
  );
  useEffect(() => (bridge.embedded ? undefined : mountNativeListSizing()), [bridge.embedded]);
  const List = bridge.List;
  const initialHeight = groups.reduce(
    (sum, project) =>
      sum +
      34 +
      (collapsed.has(project.viewKey) ? 0 : Math.min(5, project.workspaces.length) * 52 + 24),
    0,
  );
  return (
    <View
      testID={`native-host-projects-${host.host.serverId}`}
      {...(Platform.OS === "web" && !bridge.embedded
        ? { dataSet: { nativehostlist: host.host.serverId } }
        : {})}
      style={
        bridge.embedded
          ? { minHeight: 1, paddingLeft: 16 }
          : { height: Math.max(40, initialHeight), minHeight: 1, paddingLeft: 16 }
      }
    >
      <List
        embedded={bridge.embedded}
        groupMode="project"
        projects={directory.projects}
        projectIconTargets={iconTargets}
        workspaceGroups={[]}
        pinnedGroups={{ pinnedChats: [], unpinnedProjects: groups }}
        hasProjectsBeforeFilter={groups.length > 0}
        hasActiveProjectFilter={false}
        workspaceEntriesByKey={entries}
        collapsedProjectKeys={collapsed}
        onToggleProjectCollapsed={(key: string) => {
          const group = groups.find((group) => group.viewKey === key);
          const project = host.projects.find((project) =>
            group?.hosts.some((placement) => placement.projectId === project.id),
          );
          if (project) onToggle(project);
        }}
        shortcutIndexByWorkspaceKey={new Map()}
      />
    </View>
  );
}
