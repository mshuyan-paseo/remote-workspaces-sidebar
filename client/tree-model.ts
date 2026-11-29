import type { PaseoAgent } from "./paseo-types";
import { entityKey, hostKey, type Preferences } from "../shared/preferences";
import type { HostData, HostNode, ProjectNode, WorkspaceNode } from "./types";

export function timestamp(value: string | null | undefined): number {
  const parsed = value ? Date.parse(value) : 0;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

type Sortable = {
  name: string;
  id: string;
  running: boolean;
  needsFollowUp?: boolean;
  finishedAt: number;
};
export function getAttentionStatus(
  statuses: Iterable<string | undefined>,
  running = false,
): ProjectNode["attentionStatus"] {
  let result: ProjectNode["attentionStatus"];
  for (const status of statuses) {
    if (status === "needs_input") return "needs_input";
    if (status === "attention" && !running) result = "attention";
  }
  return result;
}
function compareNames(left: Sortable, right: Sortable) {
  return (
    left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: "base" }) ||
    left.id.localeCompare(right.id)
  );
}

export function compareNodes(preferences: Preferences) {
  return (left: Sortable, right: Sortable): number => {
    if (preferences.runningFirst && !!left.needsFollowUp !== !!right.needsFollowUp)
      return left.needsFollowUp ? -1 : 1;
    if (preferences.runningFirst && left.running !== right.running) return left.running ? -1 : 1;
    const direction = preferences.direction === "asc" ? 1 : -1;
    if (preferences.sort === "name") return direction * compareNames(left, right);
    // Unknown execution times always stay last, including oldest-first mode.
    if (!!left.finishedAt !== !!right.finishedAt) return left.finishedAt ? -1 : 1;
    return direction * (left.finishedAt - right.finishedAt) || compareNames(left, right);
  };
}

function agentExecution(agents: readonly PaseoAgent[]) {
  const execution = new Map<
    string,
    {
      status: WorkspaceNode["status"];
      needsFollowUp: boolean;
      activityAt: number;
      finishedAt: number;
    }
  >();
  for (const agent of agents) {
    if (
      !agent.workspaceId ||
      agent.archivedAt ||
      (agent as PaseoAgent & { internal?: boolean }).internal
    )
      continue;
    const state = execution.get(agent.workspaceId) ?? {
      status: "done",
      needsFollowUp: false,
      activityAt: -1,
      finishedAt: 0,
    };
    const activityAt = Math.max(timestamp(agent.updatedAt), timestamp(agent.attentionTimestamp));
    if (activityAt > state.activityAt) {
      // activeTurn=null explicitly closes a turn even if lifecycle status still says running.
      // Older hosts omit the field, so retain their status-only fallback.
      const running =
        agent.activeTurn === undefined ? agent.status === "running" : agent.activeTurn !== null;
      state.status =
        agent.pendingPermissions.length > 0 || agent.attentionReason === "permission"
          ? "needs_input"
          : agent.status === "error" || agent.attentionReason === "error"
            ? "failed"
            : running
              ? "running"
              : agent.requiresAttention
                ? "attention"
                : "done";
      // Failure is an ended turn too: explicit acknowledgement clears its priority.
      // Older hosts omit requiresAttention, so retain their attention/failure fallback.
      state.needsFollowUp =
        running ||
        agent.status === "initializing" ||
        state.status === "needs_input" ||
        (agent.requiresAttention ?? (state.status === "attention" || state.status === "failed"));
      state.activityAt = activityAt;
    }
    // Never use updatedAt, createdAt or lastUserMessageAt as an execution end.
    if (agent.attentionReason === "finished" || agent.attentionReason === "error") {
      state.finishedAt = Math.max(state.finishedAt, timestamp(agent.attentionTimestamp));
    }
    execution.set(agent.workspaceId, state);
  }
  return execution;
}

/** Aggregate before search: filtering out a child must not alter its project's rank. */
export function buildTree(
  data: readonly HostData[],
  preferences: Preferences,
  query: string,
): HostNode[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const matches = (text: string) => terms.every((term) => text.toLocaleLowerCase().includes(term));
  const comparator = compareNodes(preferences);
  return data.flatMap((entry) => {
    const projects = new Map<string, ProjectNode>();
    const agents = agentExecution(entry.agents);
    for (const project of entry.projects) {
      projects.set(project.projectId, {
        key: entityKey(entry.host.serverId, "project", project.projectId),
        id: project.projectId,
        hostId: entry.host.serverId,
        name: project.projectDisplayName,
        path: project.projectRootPath,
        kind: project.projectKind,
        nativeProjectKey:
          "projectKey" in project && typeof project.projectKey === "string"
            ? project.projectKey
            : null,
        finishedAt: 0,
        running: false,
        needsFollowUp: false,
        workspaces: [],
        totalWorkspaces: 0,
      });
    }
    for (const workspace of entry.workspaces) {
      const visibility = workspace as typeof workspace & {
        background?: boolean;
        internal?: boolean;
      };
      if (visibility.background || visibility.internal || workspace.archivingAt) continue;
      let project = projects.get(workspace.projectId);
      if (!project) {
        project = {
          key: entityKey(entry.host.serverId, "project", workspace.projectId),
          id: workspace.projectId,
          hostId: entry.host.serverId,
          name: workspace.projectDisplayName,
          path: workspace.projectRootPath,
          kind: workspace.projectKind,
          finishedAt: 0,
          running: false,
          needsFollowUp: false,
          workspaces: [],
          totalWorkspaces: 0,
        };
        projects.set(project.id, project);
      }
      const execution = agents.get(workspace.id);
      const statusIsEnded =
        workspace.status === "done" ||
        workspace.status === "failed" ||
        workspace.status === "attention";
      const finishedAt = Math.max(
        execution?.finishedAt ?? 0,
        statusIsEnded ? timestamp(workspace.statusEnteredAt) : 0,
      );
      // A workspace descriptor can arrive before/after its session update. Once session
      // state is known, do not OR an old workspace running flag back into the live state.
      const status = execution?.status ?? workspace.status;
      const running = status === "running";
      const needsFollowUp = execution?.needsFollowUp ?? status !== "done";
      const node: WorkspaceNode = {
        key: entityKey(entry.host.serverId, "workspace", workspace.id),
        id: workspace.id,
        hostId: entry.host.serverId,
        name: workspace.name,
        directory: workspace.workspaceDirectory ?? workspace.projectRootPath,
        branch: workspace.gitRuntime?.currentBranch ?? null,
        kind: workspace.workspaceKind,
        status,
        finishedAt,
        running,
        needsFollowUp,
        statusEnteredAt: workspace.statusEnteredAt,
        labels: workspace.labels ?? [],
      };
      project.workspaces.push(node);
      project.totalWorkspaces++;
      project.finishedAt = Math.max(project.finishedAt, finishedAt);
      project.running ||= running;
      project.needsFollowUp ||= needsFollowUp;
    }
    const allProjects = [...projects.values()].sort(comparator);
    let totalWorkspaces = 0;
    for (const project of allProjects) {
      project.attentionStatus = getAttentionStatus(
        project.workspaces.map((workspace) => workspace.status),
        project.running,
      );
      project.workspaces.sort(comparator);
      totalWorkspaces += project.totalWorkspaces;
    }
    const visible = allProjects.flatMap((project) => {
      const parentText = `${entry.host.label} ${project.name} ${project.path}`;
      if (matches(parentText)) return [project];
      const workspaces = project.workspaces.filter((workspace) =>
        matches(`${parentText} ${workspace.name} ${workspace.directory} ${workspace.branch ?? ""}`),
      );
      return workspaces.length > 0 ? [{ ...project, workspaces }] : [];
    });
    if (terms.length > 0 && visible.length === 0 && !matches(entry.host.label)) return [];
    return [
      {
        ...entry,
        key: hostKey(entry.host.serverId),
        projects: visible,
        totalProjects: allProjects.length,
        totalWorkspaces,
      },
    ];
  });
}
