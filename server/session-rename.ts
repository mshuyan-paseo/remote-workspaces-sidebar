/** R67: rename one session exclusively through this host's official public `paseo agent update` CLI. */
import { existsSync } from "node:fs";
import { posix, win32 } from "node:path";
import { execCommand as sdkExecCommand } from "@getpaseo/plugin/server";
import { isValidSessionAgentId, normalizeSessionRenameTitle, type RenameSessionRpcOutput } from "../shared/session-rename.ts";

export const SESSION_RENAME_TIMEOUT_MS = 12_000;
export const SESSION_RENAME_MAX_BUFFER = 1024 * 1024;

export interface RenameCommandExecutorResult { readonly stdout: string; readonly stderr: string; }
export type RenameCommandExecutor = (
  command: string,
  args: string[],
  options: { timeout: number; maxBuffer: number; shell: false; windowsHide: true },
) => Promise<RenameCommandExecutorResult>;

export interface ResolvePaseoCliOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly platform?: NodeJS.Platform;
  readonly execPath?: string;
  readonly resourcesPath?: string;
  readonly exists?: (path: string) => boolean;
}

function envValue(env: Readonly<Record<string, string | undefined>>, name: string): string | undefined {
  const key = Object.keys(env).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : env[key];
}

function fileExists(path: string, exists: (path: string) => boolean): boolean {
  try { return exists(path); } catch { return false; }
}

/**
 * Locate the CLI bundled with THIS running Paseo installation, not whatever a
 * terminal PATH happens to contain. Order: host-configured PASEO_CLI, the
 * installed Electron resources lane, then (last resort) PATH with PATHEXT.
 */
export function resolvePaseoCliPath(options: ResolvePaseoCliOptions = {}): string | null {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const path = platform === "win32" ? win32 : posix;
  const delimiter = platform === "win32" ? ";" : ":";
  const exists = options.exists ?? existsSync;
  const exeName = platform === "win32" ? "paseo.cmd" : "paseo";

  const configured = envValue(env, "PASEO_CLI")?.trim();
  if (configured) {
    const absolute = path.isAbsolute(configured) ? configured : path.resolve(configured);
    if (fileExists(absolute, exists)) return absolute;
    // A stale path in the environment must not mask the bundled CLI below.
  }

  const resourceCandidates: string[] = [];
  const resources = options.resourcesPath ?? (process as unknown as { resourcesPath?: string }).resourcesPath;
  if (typeof resources === "string" && resources.length > 0) resourceCandidates.push(resources);
  const execPath = options.execPath ?? process.execPath;
  if (typeof execPath === "string" && execPath.length > 0) {
    // Packaged desktop: <install>/<app>.exe + <install>/resources/bin/paseo.cmd.
    if (platform === "win32" || path.basename(execPath).toLowerCase().endsWith(".exe")) {
      resourceCandidates.push(path.join(path.dirname(execPath), "resources"));
    }
  }
  for (const resourceRoot of resourceCandidates) {
    const candidate = path.join(resourceRoot, "bin", exeName);
    if (fileExists(candidate, exists)) return path.resolve(candidate);
  }

  const pathValue = envValue(env, "PATH") ?? "";
  if (pathValue.length > 0) {
    const extensions = platform === "win32"
      ? (envValue(env, "PATHEXT") ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)
      : [""];
    const names = platform === "win32" ? ["paseo.cmd", "paseo.exe", "paseo.bat", "paseo", "paseo.com"] : ["paseo"];
    for (const directory of pathValue.split(delimiter).filter(Boolean)) {
      for (const name of names) {
        const candidate = path.join(directory.replace(/^"|"$/g, ""), name);
        if (fileExists(candidate, exists)) return path.resolve(candidate);
      }
      if (platform !== "win32") continue;
      for (const ext of extensions) {
        const candidate = path.join(directory, `paseo${ext.toLowerCase()}`);
        if (fileExists(candidate, exists)) return path.resolve(candidate);
      }
    }
  }
  return null;
}

/** argv only: no shell string is ever constructed. `--name=` keeps leading '-' titles as values. */
export function buildOfficialAgentUpdateArgs(agentId: string, normalizedTitle: string): string[] {
  return ["agent", "update", "--json", `--name=${normalizedTitle}`, "--", agentId];
}

/**
 * R67 Windows .cmd boundary (主控裁决方案1): only the command actually being
 * executed decides. A Windows host invoking a batch shim cannot carry an ASCII
 * double quote through its public execCommand contract without silently
 * dropping it, so reject explicitly. POSIX `paseo` (e.g. cage) and direct
 * non-.cmd executables keep the quote verbatim. Never reach into the packaged
 * app.asar.unpacked internals or build a shell string to work around this.
 */
export function isWindowsCmdInvocation(command: string, platform: NodeJS.Platform): boolean {
  return platform === "win32" && /\.(?:cmd|bat)$/i.test(command.trim());
}

export const WINDOWS_CMD_QUOTE_MESSAGE = "Windows 端官方命令行暂不支持英文双引号，请改用中文引号或去掉后重试。";

interface CommandFailure {
  readonly code?: string | number | null;
  readonly killed?: boolean;
  readonly signal?: string | null;
  readonly message?: string;
  readonly stdout?: string;
  readonly stderr?: string;
}

const fail = (code: RenameSessionRpcOutput["code"], message: string, outcomeUnknown = false): RenameSessionRpcOutput =>
  ({ ok: false, code, message, ...(outcomeUnknown ? { outcomeUnknown: true } : {}) });

/** Classify without echoing raw CLI stderr (it may contain private paths/credentials). */
export function classifyRenameFailure(error: unknown): RenameSessionRpcOutput {
  const info = (error ?? {}) as CommandFailure;
  if (info.code === "ENOENT") return fail("cli_missing", "无法找到该主机随 Paseo 安装的官方命令行，无法重命名会话。请确认 Paseo 安装完整后重试。");
  if (info.killed === true || info.signal === "SIGTERM" || info.signal === "SIGKILL" || info.code === "ETIMEDOUT") {
    return fail("timeout", "重命名请求超时，结果未知，未自动重发。请先查看会话标题是否已更新，再决定是否重试。", true);
  }
  const combined = `${info.stderr ?? ""}\n${info.stdout ?? ""}\n${info.message ?? ""}`.toLowerCase();
  if (/archiv/.test(combined)) return fail("archived", "该会话已归档，无法重命名。");
  if (/(agent|session).{0,24}(not found|does not exist|unknown|no such)|not found.{0,24}(agent|session)|no agent|unknown agent/.test(combined)) {
    return fail("not_found", "该会话不存在或已被删除，无法重命名。");
  }
  if (/timed?\s*out|timeout/.test(combined)) return fail("timeout", "重命名请求超时，结果未知，未自动重发。请先查看会话标题是否已更新，再决定是否重试。", true);
  return fail("failed", "重命名失败，会话标题未确认更新。请稍后重试。");
}

export interface RenameSessionOnHostOptions {
  readonly agentId: string;
  readonly title: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly platform?: NodeJS.Platform;
  readonly execPath?: string;
  readonly resourcesPath?: string;
  readonly exists?: (path: string) => boolean;
  readonly exec?: RenameCommandExecutor;
  readonly timeoutMs?: number;
}

export async function renameSessionOnHost(options: RenameSessionOnHostOptions): Promise<RenameSessionRpcOutput> {
  if (!isValidSessionAgentId(options.agentId)) return fail("invalid_agent", "会话 ID 格式无效，无法重命名。");
  const normalized = normalizeSessionRenameTitle(options.title);
  if (!normalized.ok) return fail(normalized.code, normalized.message);
  const command = resolvePaseoCliPath(options);
  if (!command) return fail("cli_missing", "无法找到该主机随 Paseo 安装的官方命令行，无法重命名会话。请确认 Paseo 安装完整后重试。");
  const platform = options.platform ?? process.platform;
  if (isWindowsCmdInvocation(command, platform) && normalized.title.includes('"')) {
    return fail("windows_cmd_quote", WINDOWS_CMD_QUOTE_MESSAGE);
  }
  const exec = options.exec ?? (sdkExecCommand as unknown as RenameCommandExecutor);
  const args = buildOfficialAgentUpdateArgs(options.agentId, normalized.title);
  try {
    const result = await exec(command, args, {
      timeout: options.timeoutMs ?? SESSION_RENAME_TIMEOUT_MS,
      maxBuffer: SESSION_RENAME_MAX_BUFFER,
      shell: false,
      windowsHide: true,
    });
    // Defensive: a CLI could exit 0 with an explicit accepted:false JSON verdict.
    try {
      const parsed = JSON.parse(result.stdout) as { accepted?: unknown };
      if (parsed && parsed.accepted === false) return fail("failed", "主机拒绝了本次重命名，请稍后重试。");
    } catch { /* ordinary text/success output */ }
    return { ok: true, code: "renamed", message: "会话名称已更新。" };
  } catch (error) {
    return classifyRenameFailure(error);
  }
}
