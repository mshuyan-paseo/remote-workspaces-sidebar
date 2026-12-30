import type { PluginServerContext } from "@getpaseo/plugin/server";
import { removeProjectWithPaseo, renameSessionWithPaseo } from "./server/public-paseo-rpc.ts";
import { removeProjectRpc, renameSessionRpc } from "./shared/contracts.ts";

export default function contribute(server: PluginServerContext) {
  // Capture only the stable daemon id string. context.paseo is passed straight
  // into each call and is never stored across handler invocations.
  const localServerId = server.host.id;
  server.handle(removeProjectRpc, async ({ serverId, projectId, force }, context) =>
    removeProjectWithPaseo({ serverId, projectId, force, localServerId, paseo: context.paseo }),
  );
  server.handle(renameSessionRpc, async ({ agentId, title }, context) =>
    renameSessionWithPaseo({ agentId, title, paseo: context.paseo }),
  );
  return () => {};
}
