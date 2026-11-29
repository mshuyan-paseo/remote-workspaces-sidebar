import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

// Only counts and capability flags; never names, paths, messages or credentials.
export const SIDEBAR_BUILD = "2026-10-22-session-space-input-fold-4";
export const reportSidebar = defineRpc({
  name: "sidebar.ready",
  input: z.object({
    build: z.string().optional(),
    renderer: z.enum(["app-native", "portable"]).optional(),
    platform: z.enum(["web", "ios", "android"]),
    hosts: z.number().int().nonnegative(),
    projects: z.number().int().nonnegative(),
    workspaces: z.number().int().nonnegative(),
    ready: z.boolean(),
    replacementEnabled: z.boolean(),
    nativeListsHidden: z.number().int().nonnegative(),
    integration: z
      .object({
        supported: z.boolean(),
        visible: z.boolean().optional(),
        ready: z.boolean().optional(),
        labelFontSize: z.number().optional(),
        nativeWorkspaceRows: z.number().optional(),
      })
      .optional(),
  }),
  output: z.object({ accepted: z.boolean() }),
});
