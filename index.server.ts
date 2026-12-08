import type { PluginServerContext } from "@getpaseo/plugin/server";
import { removeProjectOnHost } from "./server/project-remover.ts";
import { removeProjectRpc } from "./shared/contracts.ts";

export default function contribute(server: PluginServerContext) {
  server.handle(removeProjectRpc, async ({ serverId, projectId }) =>
    removeProjectOnHost({ serverId, projectId }),
  );
  return () => {};
}
