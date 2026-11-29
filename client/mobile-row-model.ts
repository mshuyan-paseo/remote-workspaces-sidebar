// Paseo 0.12.0 identity palette and compact status-age rules, shared by native rows.
const colors = [
  "#7a6aa8",
  "#3d7ea6",
  "#388068",
  "#a4673a",
  "#b05c80",
  "#6a70b8",
  "#368080",
  "#b06260",
  "#8f7838",
  "#5179b0",
];
export function projectIdentityColor(key: string): string {
  let hash = 0;
  for (const character of key) hash = (31 * hash + character.charCodeAt(0)) >>> 0;
  return colors[hash % colors.length];
}

export function compactStatusAge(value: string | null | undefined, now = Date.now()): string {
  if (!value) return "";
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "";
  const elapsed = now - time;
  if (elapsed < 60_000) return "now";
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m`;
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h`;
  if (elapsed < 604_800_000) return `${Math.floor(elapsed / 86_400_000)}d`;
  const date = new Date(time);
  return `${date.toLocaleDateString("en-US", { month: "short" })} ${date.getDate()}`;
}
