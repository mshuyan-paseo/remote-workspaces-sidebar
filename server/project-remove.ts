import { execCommand } from "@getpaseo/plugin/server";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

interface RemoveInput {
  serverId: string;
  projectId: string;
}

export async function removeProjectOnHost(
  input: RemoveInput,
  host: {
    serverId: string;
    list(): Promise<readonly { projectId: string }[]>;
    run(projectId: string): Promise<{ projectId: string; removedWorkspaceIds: string[] }>;
  },
): Promise<{ removedWorkspaceIds: string[] }> {
  if (input.serverId !== host.serverId)
    throw new Error(
      "Project belongs to another host. Select this plugin on that host before removing it.",
    );
  if (!(await host.list()).some((project) => project.projectId === input.projectId))
    throw new Error("Project no longer exists. Refresh the project list.");
  const result = await host.run(input.projectId);
  if (
    result.projectId !== input.projectId ||
    !Array.isArray(result.removedWorkspaceIds) ||
    !result.removedWorkspaceIds.every((id) => typeof id === "string")
  )
    throw new Error("Host did not confirm project removal");
  return { removedWorkspaceIds: result.removedWorkspaceIds };
}

/** SDK 0.11.4 exposes project listing only. The official CLI uses the same
 * removeProject request as the app, without archiving/deleting files ourselves. */
export function localProjectRemover(list: () => Promise<readonly { projectId: string }[]>) {
  const home = process.env.PASEO_HOME?.trim() || join(homedir(), ".paseo");
  const serverId = readFileSync(join(home, "server-id"), "utf8").trim();
  const bundled = join(
    dirname(process.execPath),
    "resources",
    "bin",
    process.platform === "win32" ? "paseo.cmd" : "paseo",
  );
  const cli = process.env.PASEO_CLI?.trim() || (existsSync(bundled) ? bundled : "paseo");
  return (input: RemoveInput) =>
    removeProjectOnHost(input, {
      serverId,
      list,
      async run(projectId) {
        const { stdout } = await execCommand(
          cli,
          ["--home", home, "project", "delete", projectId, "--json"],
          {
            env: process.env,
            timeout: 45_000,
            maxBuffer: 1024 * 1024,
          },
        );
        return JSON.parse(stdout);
      },
    });
}
