import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { PROJECT_REMOVAL_BLOCKED_CODE } from "./removal-errors.ts";

export const removalBlockedWarningSchema = z.object({
  workspaceId: z.string(),
  message: z.string(),
  code: z.string().optional(),
  pluginName: z.string().optional(),
});

export const removalBlockedResponseSchema = z.object({
  ok: z.literal(false),
  status: z.literal("blocked"),
  code: z.literal(PROJECT_REMOVAL_BLOCKED_CODE),
  message: z.string(),
  warnings: z.array(removalBlockedWarningSchema),
});

export const removalSucceededResponseSchema = z.object({
  removedWorkspaceIds: z.array(z.string()),
});

export const removeProjectResponseSchema = z.union([
  removalSucceededResponseSchema,
  removalBlockedResponseSchema,
]);

export type RemoveProjectBlockedWarning = z.infer<typeof removalBlockedWarningSchema>;
export type RemoveProjectBlockedOutput = z.infer<typeof removalBlockedResponseSchema>;
export type RemoveProjectSucceededOutput = z.infer<typeof removalSucceededResponseSchema>;
export type RemoveProjectRpcOutput = z.infer<typeof removeProjectResponseSchema>;

const removeProjectRpcInputSchema = z.object({
  serverId: z.string().min(1),
  projectId: z.string().min(1),
  /** R222-R1 M01: omitted/false = official safety check; true = user explicitly confirmed force. */
  force: z.boolean().optional(),
});

export type RemoveProjectRpcInput = z.infer<typeof removeProjectRpcInputSchema>;

export const removeProjectRpc = defineRpc({
  name: "remote-workspaces-sidebar.remove-project",
  permissions: ["daemon.manage"],
  input: removeProjectRpcInputSchema,
  output: removeProjectResponseSchema,
});

export const renameSessionRpc = defineRpc({
  name: "remote-workspaces-sidebar.rename-session",
  permissions: ["daemon.manage"],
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
