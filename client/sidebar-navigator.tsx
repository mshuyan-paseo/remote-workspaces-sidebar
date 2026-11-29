import { useRpc, type PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { Icon, TextInput } from "@getpaseo/plugin/client/react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
} from "react-native";
import { reportSidebar, SIDEBAR_BUILD } from "../shared/sidebar-diagnostics";
import { buildTree, getAttentionStatus } from "./tree-model";
import { sidebarDirectoryComplete } from "./sidebar-health";
import { useHostData } from "./use-host-data";
import { usePreferences } from "./use-preferences";
import {
  bindWorkspaceContextMenus,
  bindProjectContextMenus,
  openNativeWorkspaceMenu,
  mountSidebarReplacement,
  type SidebarIntegrationState,
  type MenuPoint,
  type NativeProjectMenuTarget,
} from "./web";
import { WorkspaceControls, type ActionTarget } from "./workspace-controls";
import type { WorkspaceNode } from "./types";
import { RunningIndicator } from "./running-indicator";
import { AttentionIndicator } from "./attention-indicator";
import { MobileSidebarProject } from "./mobile-sidebar-project";
import {
  getNativeSidebarBridge,
  NativeHostProjects,
  supportsNativeSidebarReplacement,
  useNativeSidebarReplacement,
} from "./native-sidebar";

export interface SidebarNavigatorProps extends PluginSidebarItemProps {
  excludeHostId?: string;
  includeHostId?: string;
  allowReplacement?: boolean;
  footerFirst?: boolean;
}

export function SidebarNavigator(props: SidebarNavigatorProps) {
  return <HostSidebar key={props.host.id} {...props} />;
}

function HostSidebar({
  theme,
  layout,
  openScreen,
  excludeHostId,
  includeHostId,
  allowReplacement = true,
  footerFirst = false,
}: SidebarNavigatorProps) {
  const { data: allData, retry, refreshHost } = useHostData();
  const data = allData.filter(
    (host) =>
      (!excludeHostId || host.host.serverId !== excludeHostId) &&
      (!includeHostId || host.host.serverId === includeHostId),
  );
  const { preferences, change, ready, error, retry: retryPreferences } = usePreferences();
  const [query, setQuery] = useState("");
  // The tree still opens expanded, as before. Collapsing it is now saved per host, so a tree the
  // user folds away stays folded instead of coming back on the next mount.
  const expanded = preferences.treeCollapsed === null ? true : !preferences.treeCollapsed;
  const setExpanded = (value: boolean) => change({ type: "treeCollapsed", value: !value });
  const [actionTarget, setActionTarget] = useState<ActionTarget | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const menuFallback = useRef(
    (_: { serverId: string; workspaceId: string }, _point: MenuPoint) => {},
  );
  menuFallback.current = ({ serverId, workspaceId }, point) => {
    const workspace = buildTree(data, preferences, "")
      .flatMap((host) => host.projects.flatMap((project) => project.workspaces))
      .find((workspace) => workspace.hostId === serverId && workspace.id === workspaceId);
    if (workspace) setActionTarget({ kind: "workspace", workspace, point });
  };
  const projectFallback = useRef((_: NativeProjectMenuTarget, _point: MenuPoint) => {});
  projectFallback.current = ({ serverId, projectId }, point) => {
    const project = buildTree(data, preferences, "")
      .flatMap((host) => host.projects)
      .find((project) => project.hostId === serverId && project.id === projectId);
    if (project) setActionTarget({ kind: "project", project, point });
  };
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const disposeWorkspaces = bindWorkspaceContextMenus((target, point) =>
      menuFallback.current(target, point),
    );
    const disposeProjects = bindProjectContextMenus((target, point) =>
      projectFallback.current(target, point),
    );
    return () => {
      disposeWorkspaces();
      disposeProjects();
    };
  }, []);
  const showWorkspaceMenu = (workspace: WorkspaceNode, event: GestureResponderEvent) => {
    if (
      Platform.OS === "web" &&
      openNativeWorkspaceMenu(
        { serverId: workspace.hostId, workspaceId: workspace.id },
        { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY },
      )
    )
      return;
    setActionTarget({
      kind: "workspace",
      workspace,
      point:
        Platform.OS === "web"
          ? { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY }
          : undefined,
    });
  };
  const { height } = useWindowDimensions();
  const [integration, setIntegration] = useState<SidebarIntegrationState>({
    supported: false,
    hiddenCount: 0,
  });
  const report = useRpc(reportSidebar);
  const reported = useRef("");
  const c = theme.colors;
  const chinese = preferences.language === "zh";
  // The native app renders this contribution above its own workspace list and footer, and the
  // divider under the contribution is where that list starts. Giving the tree more of the sidebar
  // is therefore what pushes the host's own Workspaces section down. The reserve below covers the
  // app's header rows and its footer icon line, which must stay visible; whatever is left over is
  // the host list, so on a phone it ends up as a sliver at the bottom. The cap bounds the whole
  // contribution, not just the scroll view, so a long tree scrolls inside it.
  const sidebarMaxHeight =
    layout.platform === "web" ? Math.max(240, height - 420) : Math.max(240, height - 360);
  const tree = useMemo(() => buildTree(data, preferences, query), [data, preferences, query]);
  const nativeBridge = useMemo(() => getNativeSidebarBridge(), []);
  const healthy = ready && !error && sidebarDirectoryComplete(data);
  const supportsReplacement =
    allowReplacement && (layout.platform === "web" || supportsNativeSidebarReplacement);
  const replace = healthy && expanded && supportsReplacement;
  useNativeSidebarReplacement(replace && !!nativeBridge);
  useEffect(() => {
    if (Platform.OS === "web" && allowReplacement)
      return mountSidebarReplacement(replace, setIntegration, theme.colors.border);
  }, [allowReplacement, replace, theme.colors.border]);
  useEffect(() => {
    if (!healthy) return;
    const input = {
      build: SIDEBAR_BUILD,
      renderer: nativeBridge ? ("app-native" as const) : ("portable" as const),
      platform: layout.platform,
      hosts: data.length,
      projects: data.reduce((sum, host) => sum + host.projects.length, 0),
      workspaces: data.reduce((sum, host) => sum + host.workspaces.length, 0),
      ready: healthy,
      replacementEnabled: replace,
      nativeListsHidden: integration.hiddenCount,
      integration,
    };
    const signature = JSON.stringify(input);
    if (reported.current === signature) return;
    reported.current = signature;
    void report(input).catch(() => {
      /* Diagnostics must never block navigation. */
    });
  }, [healthy, data, layout.platform, replace, integration, report]);
  const collapsed = new Set(preferences.collapsed);
  const searching = !!query.trim();
  const toggle = (key: string) => {
    if (ready && !searching) change({ type: "collapse", key, value: !collapsed.has(key) });
  };
  function Tool({
    label,
    icon,
    action,
    disabled,
  }: {
    label: string;
    icon: string;
    action(event: GestureResponderEvent): void;
    disabled?: boolean;
  }) {
    const size = layout.compact ? 44 : 28;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={action}
        disabled={disabled}
        style={{
          minHeight: size,
          minWidth: size,
          alignItems: "center",
          justifyContent: "center",
          opacity: disabled ? 0.35 : 1,
        }}
      >
        <Icon name={icon} size={14} color={c.foregroundMuted} />
      </Pressable>
    );
  }
  const stateColor = (status: string) =>
    status === "running"
      ? c.accent
      : status === "failed"
        ? c.statusDanger
        : status === "needs_input"
          ? c.statusWarning
          : c.foregroundMuted;
  return (
    <View
      testID="sidebar-navigator-root"
      {...(Platform.OS === "web" ? { dataSet: { ready: String(healthy) } } : {})}
      style={{
        ...(footerFirst ? { order: -1 } : {}),
        flexGrow: 1,
        flexShrink: 1,
        maxHeight: sidebarMaxHeight,
        minWidth: 0,
        width: "100%",
        paddingVertical: 4,
      }}
    >
      {/* Host-provided rows own label fonts and density, including UI-size changes. */}
      <SidebarRow
        id="tree-heading"
        icon="FolderTree"
        label={chinese ? "主机与项目" : "Hosts & projects"}
        onPress={() => setExpanded(!expanded)}
        trailing={
          <View style={{ flexDirection: "row" }}>
            <Tool
              label={chinese ? "完整导航与管理" : "Full navigator"}
              icon="Maximize2"
              action={() => openScreen({ screenId: "main" })}
            />
            <Tool
              label={chinese ? "刷新工作区树" : "Refresh tree"}
              icon="RefreshCw"
              action={retry}
            />
          </View>
        }
      />
      {expanded && (
        <>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              borderWidth: 1,
              borderColor: c.border,
              borderRadius: 6,
              marginHorizontal: 4,
              marginVertical: 5,
              paddingHorizontal: 8,
              gap: 5,
            }}
          >
            <Icon name="Search" size={13} color={c.foregroundMuted} />
            <TextInput
              accessibilityLabel="搜索主机、项目或工作区"
              placeholder={
                chinese ? "搜索主机、项目或工作区" : "Search hosts, projects, workspaces"
              }
              placeholderTextColor={c.foregroundMuted}
              value={query}
              onChangeText={setQuery}
              autoCapitalize="none"
              autoCorrect={false}
              style={{ flex: 1, minWidth: 0, paddingVertical: 7, color: c.foreground }}
            />
            {!!query && (
              <Tool
                label={chinese ? "清空搜索" : "Clear search"}
                icon="X"
                action={() => setQuery("")}
              />
            )}
          </View>
          {error && (
            <SidebarRow
              id="retry-settings"
              label="设置读取失败，点击重试"
              icon="RefreshCw"
              onPress={retryPreferences}
            />
          )}
          {!ready && <Text style={{ color: c.foregroundMuted, padding: 6 }}>正在加载…</Text>}
          <ScrollView
            style={{ flexGrow: 1, flexShrink: 1, minHeight: 0 }}
            keyboardShouldPersistTaps="handled"
          >
            {tree.map((host) => {
              const hostExpanded = searching || !collapsed.has(host.key);
              const online = host.host.status === "online";
              const hostAttention = getAttentionStatus(
                host.projects.map((project) => project.attentionStatus),
                host.projects.some((project) => project.running),
              );
              return (
                <View key={host.key}>
                  <View
                    testID={`sidebar-host-${host.host.serverId}`}
                    accessibilityState={{ expanded: hostExpanded, disabled: !ready || searching }}
                  >
                    <SidebarRow
                      id={`host-${host.host.serverId}`}
                      icon="Server"
                      label={host.host.label}
                      onPress={() => toggle(host.key)}
                      trailing={
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          {online && hostAttention ? (
                            <AttentionIndicator
                              id={`sidebar-attention-host-${host.host.serverId}`}
                              status={hostAttention}
                              color={c.statusWarning}
                              chinese={chinese}
                            />
                          ) : online && host.projects.some((project) => project.running) ? (
                            <RunningIndicator
                              id={`sidebar-running-host-${host.host.serverId}`}
                              color={c.accent}
                              label={chinese ? "运行中" : "Running"}
                            />
                          ) : (
                            <View
                              style={{
                                width: 5,
                                height: 5,
                                borderRadius: 3,
                                backgroundColor: online ? c.statusSuccess : c.foregroundMuted,
                              }}
                            />
                          )}
                          <Icon
                            name={hostExpanded ? "ChevronDown" : "ChevronRight"}
                            size={12}
                            color={c.foregroundMuted}
                          />
                        </View>
                      }
                    />
                  </View>
                  {hostExpanded && (
                    <>
                      {host.loading && (
                        <Text style={{ color: c.foregroundMuted, paddingLeft: 28 }}>加载中…</Text>
                      )}
                      {!online && (
                        <Text style={{ color: c.foregroundMuted, paddingLeft: 28 }}>
                          {chinese ? "离线" : "Offline"}
                        </Text>
                      )}
                      {!!host.error && (
                        <Text style={{ color: c.statusDanger, paddingLeft: 28 }}>
                          {chinese ? "连接失败，请刷新重试" : "Connection failed; refresh to retry"}
                        </Text>
                      )}
                      {nativeBridge ? (
                        <NativeHostProjects
                          bridge={nativeBridge}
                          host={host}
                          preferences={preferences}
                          searching={searching}
                          onToggle={(project) => toggle(project.key)}
                        />
                      ) : (
                        host.projects.map((project) => {
                          const projectExpanded = searching || !collapsed.has(project.key);
                          if (layout.platform !== "web")
                            return (
                              <MobileSidebarProject
                                key={project.key}
                                project={project}
                                expanded={projectExpanded}
                                online={online}
                                ready={ready}
                                hostLabel={host.host.label}
                                showHost={data.length > 1}
                                theme={theme}
                                chinese={chinese}
                                toggle={() => toggle(project.key)}
                                create={() => setActionTarget({ kind: "create", project })}
                                projectMenu={() => setActionTarget({ kind: "project", project })}
                                workspaceMenu={(workspace) =>
                                  setActionTarget({ kind: "workspace", workspace })
                                }
                                openWorkspace={(workspace) =>
                                  openScreen({
                                    screenId: "open-workspace",
                                    params: {
                                      serverId: workspace.hostId,
                                      workspaceId: workspace.id,
                                    },
                                  })
                                }
                              />
                            );
                          return (
                            <View key={project.key}>
                              <View
                                testID={`sidebar-project-${project.hostId}-${project.id}`}
                                {...(Platform.OS === "web"
                                  ? {
                                      dataSet: {
                                        sidebarproject: project.id,
                                        sidebarhost: project.hostId,
                                        nativeprojectkey: project.nativeProjectKey ?? "",
                                      },
                                    }
                                  : {})}
                                accessibilityState={{
                                  expanded: projectExpanded,
                                  disabled: !ready || searching,
                                }}
                                style={{ paddingLeft: 16 }}
                              >
                                <SidebarRow
                                  id={`project-${project.hostId}-${project.id}`}
                                  icon={projectExpanded ? "FolderOpen" : "Folder"}
                                  label={project.name}
                                  onPress={() => toggle(project.key)}
                                  trailing={
                                    <View style={{ flexDirection: "row", alignItems: "center" }}>
                                      {online && project.attentionStatus ? (
                                        <AttentionIndicator
                                          id={`sidebar-attention-project-${project.hostId}-${project.id}`}
                                          status={project.attentionStatus}
                                          color={c.statusWarning}
                                          chinese={chinese}
                                        />
                                      ) : (
                                        online &&
                                        project.running && (
                                          <RunningIndicator
                                            id={`sidebar-running-project-${project.hostId}-${project.id}`}
                                            color={c.accent}
                                            label={chinese ? "运行中" : "Running"}
                                          />
                                        )
                                      )}
                                      <Tool
                                        label={`${chinese ? "新建会话" : "New session"}: ${project.name}`}
                                        icon="Plus"
                                        disabled={!online || !ready || !project.path.trim()}
                                        action={() => setActionTarget({ kind: "create", project })}
                                      />
                                      <Icon
                                        name={projectExpanded ? "ChevronDown" : "ChevronRight"}
                                        size={12}
                                        color={c.foregroundMuted}
                                      />
                                    </View>
                                  }
                                />
                              </View>
                              {projectExpanded &&
                                project.workspaces.map((workspace) => (
                                  <View
                                    key={workspace.key}
                                    testID={`sidebar-workspace-${workspace.hostId}-${workspace.id}`}
                                    accessibilityState={{ disabled: !online }}
                                    aria-disabled={!online}
                                    {...(Platform.OS === "web"
                                      ? {
                                          dataSet: {
                                            sidebarworkspace: workspace.id,
                                            sidebarhost: workspace.hostId,
                                          },
                                        }
                                      : {})}
                                    style={{ paddingLeft: 32, opacity: online ? 1 : 0.5 }}
                                  >
                                    <SidebarRow
                                      id={`workspace-${workspace.hostId}-${workspace.id}`}
                                      icon="MessageSquare"
                                      label={workspace.name}
                                      onPress={() => {
                                        if (online)
                                          openScreen({
                                            screenId: "open-workspace",
                                            params: {
                                              serverId: workspace.hostId,
                                              workspaceId: workspace.id,
                                            },
                                          });
                                      }}
                                      trailing={
                                        <View
                                          style={{ flexDirection: "row", alignItems: "center" }}
                                        >
                                          {online &&
                                          (workspace.status === "needs_input" ||
                                            workspace.status === "attention") ? (
                                            <AttentionIndicator
                                              id={`sidebar-attention-workspace-${workspace.hostId}-${workspace.id}`}
                                              status={workspace.status}
                                              color={c.statusWarning}
                                              chinese={chinese}
                                            />
                                          ) : online && workspace.running ? (
                                            <RunningIndicator
                                              id={`sidebar-running-workspace-${workspace.hostId}-${workspace.id}`}
                                              color={c.accent}
                                              label={chinese ? "运行中" : "Running"}
                                            />
                                          ) : (
                                            <View
                                              style={{
                                                width: 5,
                                                height: 5,
                                                borderRadius: 3,
                                                backgroundColor: stateColor(workspace.status),
                                              }}
                                            />
                                          )}
                                          <Tool
                                            label={`工作区菜单: ${workspace.name}`}
                                            icon="MoreHorizontal"
                                            action={(event) => showWorkspaceMenu(workspace, event)}
                                          />
                                        </View>
                                      }
                                    />
                                  </View>
                                ))}
                            </View>
                          );
                        })
                      )}
                    </>
                  )}
                </View>
              );
            })}
          </ScrollView>
          {ready && !tree.length && (
            <Text style={{ color: c.foregroundMuted, padding: 10 }}>
              {chinese ? "没有匹配的项目或工作区" : "No matching workspaces"}
            </Text>
          )}
        </>
      )}
      {!!notice && <Text style={{ color: c.foregroundMuted }}>{notice}</Text>}
      {actionTarget && (
        <WorkspaceControls
          target={actionTarget}
          setTarget={setActionTarget}
          theme={theme}
          navigation={{
            openWorkspace: ({ workspaceId, serverId }) =>
              openScreen({
                screenId: "open-workspace",
                params: {
                  workspaceId,
                  serverId:
                    serverId ??
                    ("workspace" in actionTarget
                      ? actionTarget.workspace.hostId
                      : actionTarget.project.hostId),
                },
              }),
          }}
          language={preferences.language}
          nativeMenu={layout.platform !== "web"}
          hostLabel={
            data.find(
              (host) =>
                host.host.serverId ===
                ("workspace" in actionTarget
                  ? actionTarget.workspace.hostId
                  : actionTarget.project.hostId),
            )?.host.label
          }
          online={data.some(
            (host) =>
              host.host.serverId ===
                ("workspace" in actionTarget
                  ? actionTarget.workspace.hostId
                  : actionTarget.project.hostId) && host.host.status === "online",
          )}
          onCreated={(project) => {
            change({ type: "collapse", key: project.key, value: false });
            refreshHost(project.hostId);
          }}
          onChanged={refreshHost}
          notify={setNotice}
        />
      )}
    </View>
  );
}
