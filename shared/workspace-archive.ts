import { defineRpc } from '@getpaseo/plugin';
import { z } from 'zod';

export const workspaceArchiveState = defineRpc({
  name: 'workspace.archive-state',
  input: z.object({ workspaceIds: z.array(z.string().min(1)).max(100) }),
  output: z.object({ serverId: z.string().min(1), archived: z.array(z.object({workspaceId: z.string(), archivedAt: z.string()})) }),
});
