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

export const renameSessionRpc = defineRpc({
  name: "remote-workspaces-sidebar.rename-session",
  input: z.object({
    agentId: z.string(),
    title: z.string(),
  }),
  output: z.object({
    ok: z.boolean(),
    code: z.string(),
    message: z.string(),
    outcomeUnknown: z.boolean().optional(),
  }),
});
