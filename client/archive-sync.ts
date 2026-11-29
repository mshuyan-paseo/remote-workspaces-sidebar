import { discoverExports, reportCapability } from './compat/runtime.ts';
export interface WorkspaceCache {
  id: string;
  [key: string]: unknown;
}
export interface ArchiveReply {
  serverId: string;
  archived: Array<{ workspaceId: string; archivedAt: string }>;
}
export interface ArchiveClient {
  invokePluginRpc(plugin: string, name: string, input: unknown): Promise<unknown>;
}
export interface ArchiveStore {
  getState(): {
    sessions: Record<string, {client?: ArchiveClient | null; workspaces?: Map<string, WorkspaceCache>}>;
    removeWorkspace(serverId: string, workspaceId: string): void;
  };
  subscribe?(callback: () => void): () => void;
}
export async function reconcileArchivedWorkspaces(store: ArchiveStore, serverId: string, isCurrent: () => boolean = () => true): Promise<number> {
  const session = store.getState().sessions[serverId];
  if (!session?.client || !(session.workspaces instanceof Map)) return 0;
  const client = session.client;
  const candidates = new Map([...session.workspaces.values()].map(row => [row.id, row]));
  const ids = [...candidates.keys()];
  let removed = 0;
  for (let start = 0; start < ids.length; start += 100) {
    const batch = ids.slice(start, start + 100);
    try {
      const result = await client.invokePluginRpc('remote-workspaces-sidebar', 'workspace.archive-state', { workspaceIds: batch }) as ArchiveReply;
      if (!result || result.serverId !== serverId || !Array.isArray(result.archived)) continue;
      for (const row of result.archived) {
        if (!row || !batch.includes(row.workspaceId) || typeof row.archivedAt !== 'string' || !Number.isFinite(Date.parse(row.archivedAt))) continue;
        const current = store.getState().sessions[serverId];
        // Do not apply an older response over a newly restored/upserted workspace or connection.
        if (!isCurrent() || current?.client !== client || !(current.workspaces instanceof Map)) break;
        if (![...current.workspaces.values()].some(value => value === candidates.get(row.workspaceId))) continue;
        store.getState().removeWorkspace(serverId, row.workspaceId);
        removed++;
      }
    } catch {
      // Offline hosts, unsupported plugins and unavailable metadata preserve their cached rows.
    }
  }
  return removed;
}

/** Native desktop cache repair only; no DOM hiding and no provider/session mutation. */
export function installWorkspaceArchiveSync(): () => void {
  if(typeof document==='undefined')return ()=>{};
  let stopped=false,cleanup:(()=>void)|undefined;
  void discoverExports('remote-workspaces-sidebar',['useSessionStore'],values=>{
    const store=values.useSessionStore as ArchiveStore|undefined;
    return typeof store?.getState==='function'&&typeof store.getState().removeWorkspace==='function'&&!!store.getState().sessions;
  }).then(values=>{if(!stopped)cleanup=installStoreArchiveSync(values.useSessionStore as ArchiveStore);}).catch(error=>{
    reportCapability('remote-workspaces-sidebar','archive-cache','unavailable',error instanceof Error?error.message:'归档缓存能力不兼容');
    console.warn('[workspace-archive] 归档缓存同步未启用，当前客户端接口需要适配。');
  });
  return ()=>{stopped=true;cleanup?.();};
}

export function installStoreArchiveSync(store:ArchiveStore):()=>void {
  reportCapability('remote-workspaces-sidebar','archive-cache','ok','归档缓存同步已启用');
  let stopped = false;
  const busy = new Set<string>();
  const last = new Map<string, { time: number; client: ArchiveClient; ids: string }>();
  const tick = () => {
    if (stopped) return;
    for (const [host, session] of Object.entries(store!.getState().sessions)) {
      if (!session.client || !(session.workspaces instanceof Map) || !session.workspaces.size || busy.has(host)) continue;
      const ids = [...session.workspaces.values()].map(row => row.id).sort().join('\0');
      const previous = last.get(host);
      if (previous?.client === session.client && previous.ids === ids && Date.now() - previous.time < 15_000) continue;
      last.set(host, { client: session.client, ids, time: Date.now() });
      busy.add(host);
      void reconcileArchivedWorkspaces(store!, host, () => !stopped).finally(() => busy.delete(host));
    }
  };
  // Polling repairs missed native removal events as well as stale startup caches.
  const timer = setInterval(tick, 1500);
  tick();
  return () => { stopped = true; clearInterval(timer); };
}
