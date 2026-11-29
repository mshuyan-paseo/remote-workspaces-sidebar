import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import type { ProjectNode, WorkspaceNode } from "./types";
import { RunningIndicator } from "./running-indicator";
import { AttentionIndicator, attentionLabel } from "./attention-indicator";
import { compactStatusAge, projectIdentityColor } from "./mobile-row-model";

function Timestamp({ workspace, color }: { workspace: WorkspaceNode; color: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <Text
      testID={`workspace-timestamp-${workspace.hostId}-${workspace.id}`}
      style={{ color, fontSize: 12 }}
      numberOfLines={1}
    >
      {compactStatusAge(workspace.statusEnteredAt, now)}
    </Text>
  );
}

export function MobileSidebarProject({
  project,
  expanded,
  online,
  ready,
  hostLabel,
  showHost,
  theme,
  chinese,
  toggle,
  create,
  projectMenu,
  workspaceMenu,
  openWorkspace,
}: {
  project: ProjectNode;
  expanded: boolean;
  online: boolean;
  ready: boolean;
  hostLabel: string;
  showHost: boolean;
  theme: PluginTheme;
  chinese: boolean;
  toggle(): void;
  create(): void;
  projectMenu(): void;
  workspaceMenu(workspace: WorkspaceNode): void;
  openWorkspace(workspace: WorkspaceNode): void;
}) {
  const c = theme.colors;
  function action(label: string, icon: string, onPress: () => void, disabled = false) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={disabled}
        onPress={onPress}
        style={{
          width: 44,
          minHeight: 44,
          alignItems: "center",
          justifyContent: "center",
          opacity: disabled ? 0.35 : 1,
        }}
      >
        <Icon name={icon} size={15} color={c.foregroundMuted} />
      </Pressable>
    );
  }
  return (
    <View>
      <View
        testID={`sidebar-project-${project.hostId}-${project.id}`}
        accessibilityState={{ expanded }}
        style={{
          flexDirection: "row",
          paddingLeft: 20,
          alignItems: "center",
          opacity: online ? 1 : 0.5,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={project.name}
          accessibilityState={{ expanded }}
          disabled={!ready}
          onPress={toggle}
          onLongPress={projectMenu}
          delayLongPress={450}
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: 44,
            flexDirection: "row",
            gap: 8,
            alignItems: "center",
          }}
        >
          <View
            testID={`mobile-project-icon-${project.hostId}-${project.id}`}
            style={{
              width: 16,
              height: 16,
              backgroundColor: projectIdentityColor(
                project.nativeProjectKey ?? JSON.stringify([project.hostId, project.id]),
              ),
              borderRadius: 4,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: 10, fontWeight: "600", color: c.foreground }}>
              {Array.from(project.name)[0]?.toLocaleUpperCase()}
            </Text>
            {!expanded && online && (project.attentionStatus || project.running) && (
              <View
                style={{
                  position: "absolute",
                  right: -5,
                  bottom: -4,
                  borderRadius: 8,
                  backgroundColor: c.surface0,
                }}
              >
                {project.attentionStatus ? (
                  <AttentionIndicator
                    id={`sidebar-attention-project-${project.hostId}-${project.id}`}
                    status={project.attentionStatus}
                    color={c.statusWarning}
                    chinese={chinese}
                  />
                ) : (
                  <RunningIndicator
                    id={`sidebar-running-project-${project.hostId}-${project.id}`}
                    color={c.accent}
                    label={chinese ? "运行中" : "Running"}
                  />
                )}
              </View>
            )}
          </View>
          <Text numberOfLines={1} style={{ flex: 1, color: c.foregroundMuted, fontSize: 14 }}>
            {project.name}
          </Text>
          <Icon
            name={expanded ? "ChevronDown" : "ChevronRight"}
            size={12}
            color={c.foregroundMuted}
          />
        </Pressable>
        {action(
          `${chinese ? "新建会话" : "New session"}: ${project.name}`,
          "Plus",
          create,
          !online || !ready || !project.path.trim(),
        )}
        {action(
          `${chinese ? "项目菜单" : "Project menu"}: ${project.name}`,
          "MoreHorizontal",
          projectMenu,
        )}
      </View>
      {expanded &&
        project.workspaces.map((workspace) => (
          <View
            key={workspace.key}
            testID={`sidebar-workspace-${workspace.hostId}-${workspace.id}`}
            accessibilityState={{ disabled: !online }}
            style={{
              flexDirection: "row",
              paddingLeft: 20,
              alignItems: "center",
              opacity: online ? 1 : 0.5,
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={workspace.name}
              disabled={!online}
              onPress={() => openWorkspace(workspace)}
              onLongPress={() => workspaceMenu(workspace)}
              delayLongPress={450}
              style={{ flex: 1, minWidth: 0, paddingVertical: 7, gap: 3 }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <View style={{ width: 16, alignItems: "center" }}>
                  {online &&
                  (workspace.status === "needs_input" || workspace.status === "attention") ? (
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
                      testID={`workspace-idle-${workspace.hostId}-${workspace.id}`}
                      style={{
                        width: 5,
                        height: 5,
                        borderRadius: 3,
                        backgroundColor:
                          workspace.status === "failed"
                            ? c.statusDanger
                            : workspace.status === "needs_input"
                              ? c.statusWarning
                              : c.foregroundMuted,
                      }}
                    />
                  )}
                </View>
                <Text
                  style={{ flex: 1, color: c.foreground, fontSize: 15, fontWeight: "500" }}
                  numberOfLines={1}
                >
                  {workspace.name}
                </Text>
                {online &&
                  (workspace.status === "needs_input" || workspace.status === "attention") && (
                    <Text style={{ color: c.statusWarning, fontSize: 11 }}>
                      {attentionLabel(workspace.status, chinese)}
                    </Text>
                  )}
                <Timestamp workspace={workspace} color={c.foregroundMuted} />
              </View>
              {(showHost || workspace.branch || !!workspace.labels?.length) && (
                <View
                  testID={`workspace-metadata-${workspace.hostId}-${workspace.id}`}
                  style={{
                    marginLeft: 24,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    flexWrap: "wrap",
                  }}
                >
                  {workspace.branch && (
                    <>
                      <Icon name="GitBranch" size={11} color={c.foregroundMuted} />
                      <Text style={{ color: c.foregroundMuted, fontSize: 11 }} numberOfLines={1}>
                        {workspace.branch}
                      </Text>
                      {showHost && <Text style={{ color: c.foregroundMuted }}>·</Text>}
                    </>
                  )}
                  {showHost && (
                    <>
                      <Icon name="Server" size={11} color={c.foregroundMuted} />
                      <Text style={{ color: c.foregroundMuted, fontSize: 11 }} numberOfLines={1}>
                        {hostLabel}
                      </Text>
                    </>
                  )}
                  {!!workspace.labels?.length && (
                    <>
                      {(showHost || workspace.branch) && (
                        <Text style={{ color: c.foregroundMuted }}>·</Text>
                      )}
                      {workspace.labels.map((label) => (
                        <Text
                          key={label}
                          style={{
                            color: c.accent,
                            backgroundColor: c.surface2,
                            paddingHorizontal: 5,
                            borderRadius: 5,
                            fontSize: 11,
                          }}
                          numberOfLines={1}
                        >
                          {label}
                        </Text>
                      ))}
                    </>
                  )}
                </View>
              )}
            </Pressable>
            {action(`工作区菜单: ${workspace.name}`, "MoreHorizontal", () =>
              workspaceMenu(workspace),
            )}
          </View>
        ))}
    </View>
  );
}
