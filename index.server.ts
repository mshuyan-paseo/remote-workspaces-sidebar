import type { PluginServerContext } from "@getpaseo/plugin/server";
import { navigatorPreferences } from "./shared/preferences";
import { reportSidebar } from "./shared/sidebar-diagnostics";
import { removeProject } from "./shared/project-actions";
import { localProjectRemover } from "./server/project-remove";
import { workspaceArchiveState } from './shared/workspace-archive';
import { readWorkspaceArchiveState } from './server/workspace-archive';

export default function contribute(server: PluginServerContext) {
  server.registerSettings(navigatorPreferences);
  server.handle(workspaceArchiveState, input => readWorkspaceArchiveState(input.workspaceIds));
  server.handle(removeProject, (input, { paseo }) =>
    localProjectRemover(async () => (await paseo.projects.list()).projects)(input),
  );
  server.handle(reportSidebar, (input) => {
    console.log("[sidebar-navigator] Client ready", JSON.stringify(input));
    return { accepted: true };
  });
  return () => {};
}
