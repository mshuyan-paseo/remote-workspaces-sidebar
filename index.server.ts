import type { PluginServerContext } from "@getpaseo/plugin/server";
import { removeProjectOnHost } from "./server/project-remover.ts";
import { renameSessionOnHost } from "./server/session-rename.ts";
import { removeProjectRpc, renameSessionRpc } from "./shared/contracts.ts";

export default function contribute(server: PluginServerContext) {
  server.handle(removeProjectRpc, async ({ serverId, projectId }) =>
    removeProjectOnHost({ serverId, projectId }),
  );
  server.handle(renameSessionRpc, async ({ agentId, title }) =>
    renameSessionOnHost({ agentId, title }),
  );
  return () => {};
}
