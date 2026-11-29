import type { HostData } from "./types";

export function sidebarDirectoryComplete(data: readonly HostData[]): boolean {
  const online = data.filter((entry) => entry.host.status === "online");
  return (
    online.length > 0 &&
    online.every((entry) => entry.projectsReady && !entry.loading && !entry.error)
  );
}
