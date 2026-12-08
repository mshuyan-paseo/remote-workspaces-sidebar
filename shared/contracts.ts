import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const removeProjectRpc = defineRpc({
  name: "remote-workspaces-sidebar.remove-project",
  input: z.object({
    serverId: z.string().min(1),
    projectId: z.string().min(1),
  }),
  output: z.object({
    removedWorkspaceIds: z.array(z.string()),
  }),
});
