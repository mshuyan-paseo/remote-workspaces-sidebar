import { getPaseoClient, useRpc, type PluginScreenProps } from "@getpaseo/plugin/client";
import { copyText, Icon, Modal, TextInput } from "@getpaseo/plugin/client/react-native";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Linking, Platform, Pressable, Text, View } from "react-native";
import { removeProject } from "../shared/project-actions";
import { WorkspaceContextMenu } from "./workspace-context-menu";
import type { MenuPoint } from "./web";
import type { Language } from "./i18n";
import { messages } from "./i18n";
import {
  archiveWorkspace,
  createWorkspaceOptions,
  type CreateWorkspaceDraft,
} from "./workspace-actions";
import type { ProjectNode, WorkspaceNode } from "./types";

export type ActionTarget =
  | { kind: "create" | "project" | "remove-project"; project: ProjectNode; point?: MenuPoint }
  | { kind: "workspace" | "rename" | "archive"; workspace: WorkspaceNode; point?: MenuPoint };

export function RowAction({
  label,
  icon,
  onPress,
  disabled,
  color,
}: {
  label: string;
  icon: string;
  onPress(): void;
  disabled?: boolean;
  color: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minWidth: 40,
        minHeight: 44,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 8,
        opacity: disabled ? 0.35 : pressed ? 0.65 : 1,
      })}
    >
      <Icon name={icon} size={17} color={color} />
    </Pressable>
  );
}

export function WorkspaceControls(props: {
  target: ActionTarget;
  setTarget(target: ActionTarget | null): void;
  theme: PluginScreenProps["theme"];
  navigation: Pick<NonNullable<PluginScreenProps["navigation"]>, "openWorkspace"> | undefined;
  language: Language;
  hostLabel: string | undefined;
  online: boolean;
  onCreated(project: ProjectNode): void;
  onChanged(hostId: string): void;
  notify(message: string): void;
  nativeMenu?: boolean;
}) {
  const { target, setTarget, theme, navigation, online, onCreated, onChanged, notify } = props;
  const t = messages[props.language];
  const remove = useRpc(removeProject);
  const c = theme.colors;
  // The draft a form opens with. It comes from the target instead of the mirroring effect, because
  // the uncontrolled input only reads its initial text on the render that mounts it.
  const initialName =
    target.kind === "rename" && "workspace" in target ? target.workspace.name : "";
  const [name, setName] = useState(initialName);
  useEffect(() => {
    setName(initialName);
    setError(null);
  }, [target]);
  const [mode, setMode] = useState<CreateWorkspaceDraft["mode"]>("directory");
  const [baseRef, setBaseRef] = useState("");
  const [branchName, setBranchName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const mounted = useRef(true);
  const creationAttempt = useRef<{ signature: string; key: string } | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const hostId = "project" in target ? target.project.hostId : target.workspace.hostId;
  const entityName = "project" in target ? target.project.name : target.workspace.name;
  const title =
    target.kind === "create"
      ? t.newWorkspace
      : target.kind === "rename"
        ? t.rename
        : target.kind === "archive"
          ? t.archive
          : target.kind === "remove-project"
            ? t.removeProjectTitle
            : target.kind === "project"
              ? t.projectMenu
              : t.workspaceMenu;

  async function perform(operation: () => Promise<void>, requiresOnline = true) {
    if (busy.current) return;
    if (requiresOnline && !online) {
      setError(t.actionOffline);
      return;
    }
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      await operation();
    } catch (failure) {
      if (mounted.current) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      busy.current = false;
      if (mounted.current) setPending(false);
    }
  }

  function button(
    label: string,
    onPress: () => void,
    options: { disabled?: boolean; destructive?: boolean } = {},
  ) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={pending || options.disabled}
        onPress={onPress}
        style={({ pressed }) => ({
          minHeight: 44,
          paddingHorizontal: 14,
          paddingVertical: 12,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: c.border,
          opacity: pending || options.disabled ? 0.45 : pressed ? 0.7 : 1,
          backgroundColor: c.surface1,
        })}
      >
        <Text style={{ color: options.destructive ? c.statusDanger : c.foreground, fontSize: 13 }}>
          {label}
        </Text>
      </Pressable>
    );
  }
  function field(
    label: string,
    value: string,
    onChangeText: (value: string) => void,
    placeholder?: string,
    fieldKey?: string,
  ) {
    return (
      <View style={{ gap: 7 }}>
        <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{label}</Text>
        {/* Paseo's own native inputs stay uncontrolled. A controlled value that is re-sent on
            every keystroke races the iOS input method, so a composed draft never commits and
            the field looks like it refuses typing. Keying the input resets the draft when the
            action switches to another workspace or project. */}
        <TextInput
          key={fieldKey}
          accessibilityLabel={label}
          defaultValue={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={c.foregroundMuted}
          editable={!pending}
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={256}
          style={{
            minHeight: 44,
            color: c.foreground,
            backgroundColor: c.surface1,
            borderColor: c.border,
            borderWidth: 1,
            borderRadius: 8,
            padding: 12,
            fontSize: 14,
          }}
        />
      </View>
    );
  }
  const copy = (value: string) =>
    void perform(async () => {
      await copyText(value);
      if (!mounted.current) return;
      notify(t.copied);
      setTarget(null);
    }, false);

  const openSettings = (project: ProjectNode) =>
    void perform(async () => {
      await Linking.openURL(
        `paseo:///settings/hosts/${encodeURIComponent(project.hostId)}/projects/${encodeURIComponent(project.id)}`,
      );
      if (mounted.current) setTarget(null);
    }, false);

  // Keep the native sheet mounted while its menu changes into a confirmation/form.
  // Replacing the sheet lets its delayed dismiss callback close the next screen.
  function renderModal(content: ReactNode) {
    return (
      <Modal
        title={title}
        open
        onOpenChange={(open) => {
          if (!open && !busy.current) setTarget(null);
        }}
      >
        <Modal.Content>{content}</Modal.Content>
      </Modal>
    );
  }

  if (target.kind === "project" && props.nativeMenu)
    return renderModal(
      <WorkspaceContextMenu
        embedded
        theme={theme}
        title={t.projectMenu}
        error={error}
        close={() => setTarget(null)}
        actions={[
          {
            label: t.projectSettings,
            icon: "Settings",
            onPress: () => openSettings(target.project),
            disabled: pending,
          },
          {
            label: t.newWorkspace,
            icon: "Plus",
            onPress: () => setTarget({ kind: "create", project: target.project }),
            disabled: pending || !online || !navigation?.openWorkspace,
          },
          {
            label: t.copyPath,
            icon: "Copy",
            onPress: () => copy(target.project.path),
            disabled: pending,
          },
          {
            label: t.removeProject,
            icon: "Trash2",
            onPress: () => setTarget({ kind: "remove-project", project: target.project }),
            disabled: pending || !online,
            destructive: true,
          },
        ]}
      />,
    );
  if (
    target.kind === "workspace" &&
    (props.nativeMenu || (target.point && Platform.OS === "web"))
  ) {
    const menu = (
      <WorkspaceContextMenu
        embedded={props.nativeMenu}
        point={props.nativeMenu ? undefined : target.point}
        title={t.workspaceMenu}
        theme={theme}
        error={error}
        close={() => setTarget(null)}
        actions={[
          {
            label: t.copyPath,
            icon: "Copy",
            onPress: () => copy(target.workspace.directory),
            disabled: pending,
          },
          ...(target.workspace.branch
            ? [
                {
                  label: t.copyBranch,
                  icon: "GitBranch",
                  onPress: () => copy(target.workspace.branch!),
                  disabled: pending,
                },
              ]
            : []),
          {
            label: t.rename,
            icon: "Pencil",
            onPress: () => setTarget({ kind: "rename", workspace: target.workspace }),
            disabled: pending || !online,
          },
          {
            label: t.archive,
            icon: "Archive",
            onPress: () => setTarget({ kind: "archive", workspace: target.workspace }),
            disabled: pending || !online,
            destructive: true,
          },
        ]}
      />
    );
    return props.nativeMenu ? renderModal(menu) : menu;
  }

  return renderModal(
    <View style={{ gap: 16 }}>
      <Text testID="action-host" style={{ color: c.foregroundMuted, fontSize: 12 }}>
        {props.hostLabel ?? hostId} · {hostId}
      </Text>
      <Text style={{ color: c.foreground, fontWeight: "600" }}>{entityName}</Text>
      {!online && <Text style={{ color: c.statusWarning, fontSize: 12 }}>{t.actionOffline}</Text>}
      {target.kind === "create" && (
        <>
          <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{target.project.path}</Text>
          {field(
            t.workspaceName,
            "",
            setName,
            t.optionalTitle,
            `create:${target.project.hostId}:${target.project.id}`,
          )}
          <View style={{ gap: 8 }}>
            {(
              [
                "directory",
                ...(target.project.kind === "git" ? ["worktree" as const] : []),
              ] as const
            ).map((value) => (
              <Pressable
                key={value}
                accessibilityRole="radio"
                accessibilityState={{ checked: mode === value }}
                disabled={pending}
                onPress={() => setMode(value)}
                style={{
                  padding: 12,
                  minHeight: 44,
                  borderWidth: 1,
                  borderColor: mode === value ? c.accent : c.border,
                  borderRadius: 8,
                  flexDirection: "row",
                  gap: 10,
                  alignItems: "center",
                }}
              >
                <Icon
                  name={mode === value ? "CircleDot" : "Circle"}
                  size={16}
                  color={mode === value ? c.accent : c.foregroundMuted}
                />
                <Text style={{ color: c.foreground }}>
                  {value === "directory" ? t.directoryMode : t.worktreeMode}
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={{ color: c.foregroundMuted, fontSize: 12, lineHeight: 19 }}>
            {mode === "directory" ? t.directoryHint : t.worktreeHint}
          </Text>
          {mode === "worktree" && (
            <>
              {field(t.baseRef, baseRef, setBaseRef, t.baseRefPlaceholder)}
              {field(t.branchName, branchName, setBranchName, t.branchPlaceholder)}
            </>
          )}
          <Text style={{ color: c.foregroundMuted, fontSize: 12, lineHeight: 19 }}>
            {t.createHint}
          </Text>
          {button(
            t.create,
            () =>
              void perform(async () => {
                const draft = { title: name, mode, baseRef, branchName };
                const signature = JSON.stringify([target.project.key, draft]);
                if (creationAttempt.current?.signature !== signature)
                  creationAttempt.current = {
                    signature,
                    key: `navigator-${Date.now()}-${Math.random().toString(36).slice(2)}`,
                  };
                const created = await getPaseoClient(hostId).workspaces.create(
                  createWorkspaceOptions(target.project, draft, creationAttempt.current.key),
                );
                if (!mounted.current) return;
                onCreated(target.project);
                notify(t.created);
                setTarget(null);
                try {
                  navigation?.openWorkspace({ workspaceId: created.id, serverId: hostId });
                } catch {
                  notify(t.createdOpenFailed);
                }
              }),
            { disabled: !online || !navigation?.openWorkspace },
          )}
        </>
      )}
      {target.kind === "project" && (
        <>
          {props.nativeMenu && button(t.projectSettings, () => openSettings(target.project))}
          {button(t.newWorkspace, () => setTarget({ kind: "create", project: target.project }), {
            disabled: !online || !navigation?.openWorkspace,
          })}
          {button(t.copyPath, () => copy(target.project.path))}
          {button(
            t.removeProject,
            () => setTarget({ kind: "remove-project", project: target.project }),
            {
              disabled: !online,
              destructive: true,
            },
          )}
        </>
      )}
      {target.kind === "remove-project" && (
        <>
          <Text style={{ color: c.foregroundMuted, fontSize: 13, lineHeight: 21 }}>
            {t.removeProjectHint}
          </Text>
          {button(
            t.removeProjectConfirm,
            () =>
              void perform(async () => {
                await remove({ serverId: hostId, projectId: target.project.id });
                if (!mounted.current) return;
                onChanged(hostId);
                notify(t.projectRemoved);
                setTarget(null);
              }),
            { disabled: !online, destructive: true },
          )}
        </>
      )}
      {target.kind === "workspace" && (
        <>
          {button(t.rename, () => setTarget({ kind: "rename", workspace: target.workspace }), {
            disabled: !online,
          })}
          {button(t.copyPath, () => copy(target.workspace.directory))}
          {target.workspace.branch && button(t.copyBranch, () => copy(target.workspace.branch!))}
          {button(t.archive, () => setTarget({ kind: "archive", workspace: target.workspace }), {
            disabled: !online,
            destructive: true,
          })}
        </>
      )}
      {target.kind === "rename" && (
        <>
          {field(
            t.workspaceName,
            initialName,
            setName,
            undefined,
            `rename:${target.workspace.hostId}:${target.workspace.id}`,
          )}
          {button(
            t.save,
            () =>
              void perform(async () => {
                if (!name.trim()) throw new Error(t.nameRequired);
                await getPaseoClient(hostId)
                  .workspaces.ref(target.workspace.id)
                  .setTitle(name.trim());
                if (!mounted.current) return;
                onChanged(hostId);
                notify(t.saved);
                setTarget(null);
              }),
            { disabled: !online || !name.trim() },
          )}
        </>
      )}
      {target.kind === "archive" && (
        <>
          <Text style={{ color: c.foregroundMuted, fontSize: 13, lineHeight: 21 }}>
            {t.archiveHint}
          </Text>
          {target.workspace.kind === "worktree" && (
            <Text style={{ color: c.statusWarning, fontSize: 13, lineHeight: 21 }}>
              {t.archiveWorktreeHint}
            </Text>
          )}
          {button(
            t.archiveConfirm,
            () =>
              void perform(async () => {
                await archiveWorkspace(getPaseoClient(hostId), target.workspace);
                if (!mounted.current) return;
                onChanged(hostId);
                notify(t.archived);
                setTarget(null);
              }),
            { disabled: !online, destructive: true },
          )}
        </>
      )}
      {!!error && (
        <Text
          accessibilityRole="alert"
          style={{ color: c.statusDanger, fontSize: 12, lineHeight: 19 }}
        >
          {error}
        </Text>
      )}
      {pending && <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{t.busy}</Text>}
      {button(t.cancel, () => setTarget(null))}
    </View>,
  );
}
