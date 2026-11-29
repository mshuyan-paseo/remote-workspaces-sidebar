import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Read explicit canonical tombstones; absence from a filtered directory is NOT archival. */
export async function readWorkspaceArchiveState(workspaceIds: string[], home = process.env.PASEO_HOME?.trim() || join(homedir(), '.paseo')) {
  const [identity, raw] = await Promise.all([
    readFile(join(home, 'server-id'), 'utf8'),
    readFile(join(home, 'projects', 'workspaces.json'), 'utf8'),
  ]);
  const records: unknown = JSON.parse(raw);
  if (!Array.isArray(records) || !identity.trim()) throw new Error('Workspace archive metadata unavailable');
  const ids = new Set(workspaceIds);
  const archived = records.flatMap(record => {
    if (!record || typeof record !== 'object' || !ids.has(record.workspaceId) || typeof record.archivedAt !== 'string' || !Number.isFinite(Date.parse(record.archivedAt))) return [];
    return [{ workspaceId: String(record.workspaceId), archivedAt: record.archivedAt as string }];
  });
  return {serverId: identity.trim(), archived};
}
