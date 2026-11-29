import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const removeProject = defineRpc({
  name: "project.remove",
  input: z.object({ serverId: z.string().min(1), projectId: z.string().min(1) }),
  output: z.object({ removedWorkspaceIds: z.array(z.string()) }),
});
