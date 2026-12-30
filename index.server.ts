import type { PluginServerContext } from "@getpaseo/plugin/server";
import { removeProjectWithPaseo, renameSessionWithPaseo } from "./server/public-paseo-rpc.ts";
import { removeProjectRpc, renameSessionRpc } from "./shared/contracts.ts";

export default function contribute(server: PluginServerContext) {
  // Capture only the stable daemon id string. context.paseo is passed as a
  // direct positional argument (never wrapped into an object or stored across
  // handler invocations).
  const localServerId = server.host.id;
  server.handle(removeProjectRpc, async ({ serverId, projectId, force }, context) =>
    removeProjectWithPaseo(context.paseo, { serverId, projectId, force, localServerId }),
  );
  server.handle(renameSessionRpc, async ({ agentId, title }, context) =>
    renameSessionWithPaseo(context.paseo, { agentId, title }),
  );
  return () => {};
}
