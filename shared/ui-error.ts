/**
 * Single authoritative DISPLAY funnel for user-visible error/warning text
 * (dispatch 139 extension). Semantics are kept identical to paseo-mobile-file-open's
 * `sanitizeUiErrorMessage` so the fleet does not diverge:
 *   1. Node fs error codes → friendly Chinese (the daemon passes fs errors verbatim);
 *   2. unknown text → single-line, strip ABSOLUTE paths (quoted spans whole; unquoted
 *      spans extend across spaces while continuation segments look path-like — better
 *      over-redact than leak), redact URL credentials/query/tokens/key=value secrets,
 *      then cap length (redaction ALWAYS precedes truncation);
 *   3. unknown non-Chinese text gains the `操作失败：` explanation; already-Chinese text
 *      (the plugin's own prose, or a previous funnel pass) passes through unchanged, so
 *      the funnel is idempotent and safe to apply at every display exit.
 *
 * Display-only: judgment helpers that depend on the RAW error text
 * (isTransportDisconnectedError / removalErrorCodeOf / cleanRemovalErrorText's transport
 * stripping) run BEFORE this funnel; functional paths the user must see (workspace /
 * project directories) are never passed through here. Pure TypeScript: no DOM, React
 * Native, or Paseo imports, so it runs in the client bundle and `node --test` alike,
 * and is owned by THIS repo (no cross-repo import).
 */

export const MAX_UI_ERROR_CHARS = 300;

/** Node fs error codes → friendly Chinese (same mapping as the file-open funnel). */
const FS_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  EACCES: '权限不足，无法读取此文件，请检查文件权限后重试。',
  EPERM: '权限不足，无法读取此文件，请检查文件权限后重试。',
  EBUSY: '文件正被其他程序占用，请关闭占用程序后重试。',
  ENOENT: '文件不存在或已被移动，请刷新文件列表后重试。',
  EMFILE: '系统打开的文件过多，暂时无法读取此文件，请稍后重试。',
  ENFILE: '系统打开的文件过多，暂时无法读取此文件，请稍后重试。',
  EIO: '读取文件时发生输入/输出错误，请检查磁盘或文件状态后重试。',
  EISDIR: '该路径是文件夹，无法作为文件预览或试听。',
  ENOTDIR: '路径中的某一段不是文件夹，无法读取此文件。',
};
const FS_GENERIC_MESSAGE = '读取文件失败，请稍后重试或使用其他应用打开。';
const FS_CODE_RE = /(?:^|[^A-Za-z])(E[A-Z]{2,}|UNKNOWN):/;

const PATH_PLACEHOLDER = '[路径已隐藏]';
// Full-width punctuation (，。；：！？、) is a HARD path boundary: an unquoted path
// stops before it, so guidance prose after a path (「，请检查权限后重试」) survives.
const PATH_BOUNDARY = String.raw`\s'"<>|，。；：！？、`;
const ABS_PATH_SOURCE = String.raw`file:\/\/[^${PATH_BOUNDARY}]+|\\\\[^${PATH_BOUNDARY}]+|(?<![A-Za-z0-9])[A-Za-z]:[\\/][^${PATH_BOUNDARY}]*|(?<![\/:\w])\/[A-Za-z0-9._~\-\u4e00-\u9fff]+(?:\/[^${PATH_BOUNDARY}]*)+`;
const PATH_START_RE = new RegExp(ABS_PATH_SOURCE, 'g');
const QUOTED_ABS_PATH_RE = /(['"])(file:\/\/[^'"]*|\\\\[^'"]*|[A-Za-z]:[\\/][^'"]*|\/[^'"]*)\1/g;

// Unquoted path segments may contain spaces: after an absolute-path start, consume
// continuation segments that still look path-like (separator / dotted filename / CJK
// directory name); stop at a plain word, a clear delimiter, a URL scheme, or EOL.
const PATH_SEGMENT_RE = /^[^\s,;:!?()[\]{}"'<>|，。；：！？、（）【】《》]+/;
const URL_SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
function looksLikePathContinuation(segment: string): boolean {
  if (URL_SCHEME_RE.test(segment)) return false;
  return /[\\/]/.test(segment) || /\.[A-Za-z0-9]{1,10}/.test(segment) || /[\u4e00-\u9fff]/.test(segment);
}
function redactUnquotedAbsolutePaths(text: string): string {
  let result = '';
  let last = 0;
  PATH_START_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PATH_START_RE.exec(text)) !== null) {
    const start = match.index;
    let end = start + match[0].length;
    for (;;) {
      const rest = text.slice(end);
      const spaces = /^ +/.exec(rest);
      if (!spaces) break;
      const segmentMatch = PATH_SEGMENT_RE.exec(rest.slice(spaces[0].length));
      if (!segmentMatch || !looksLikePathContinuation(segmentMatch[0])) break;
      end += spaces[0].length + segmentMatch[0].length;
    }
    result += text.slice(last, start) + PATH_PLACEHOLDER;
    last = end;
    PATH_START_RE.lastIndex = end;
  }
  return result + text.slice(last);
}

function fsErrorMessage(raw: string): string | null {
  const match = FS_CODE_RE.exec(raw);
  if (!match) return null;
  const code = match[1]!;
  return Object.hasOwn(FS_ERROR_MESSAGES, code) ? FS_ERROR_MESSAGES[code]! : FS_GENERIC_MESSAGE;
}

/** Strip transport-layer wrapping so the user sees prose, not RPC plumbing. */
function stripTransportWrapping(text: string): string {
  return text
    .replace(/\s+requestType=\S+(?:\s+code=\S+)?$/, '')
    .replace(/\s+code=\S+$/, '')
    .replace(/^Request failed:\s*/, '')
    .replace(/\[RWS_[A-Z_]+\]\s*/g, '')
    .trim();
}

/**
 * Format an error/warning for display. Idempotent: a Chinese result (including a
 * previous funnel pass) is returned unchanged apart from single-line + cap.
 */
export function formatUiError(error: unknown, maxChars: number = MAX_UI_ERROR_CHARS): string {
  const raw = error instanceof Error
    ? error.message
    : error !== null && typeof error === 'object' && 'message' in error && typeof (error as { message?: unknown }).message === 'string'
      ? (error as { message: string }).message
      : String(error ?? '');
  const fs = fsErrorMessage(raw);
  let text: string;
  if (fs !== null) {
    text = fs;
  } else {
    const singleLine = stripTransportWrapping(raw.replace(/[\r\n\t]+/g, ' '));
    const localized = /^[\u4e00-\u9fff]/.test(singleLine.trimStart());
    let cleaned = redactUnquotedAbsolutePaths(singleLine.replace(QUOTED_ABS_PATH_RE, PATH_PLACEHOLDER))
      .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+:[^\s/@]*@/gi, '$1[redacted]@')
      .replace(/([a-z][a-z0-9+.-]*:\/\/[^\s?#]+)\?[^\s#]*/gi, '$1?[redacted]')
      .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [redacted]')
      .replace(/\b(?:github_pat_|gh[pousr]_|glpat-|xox[a-z]-|xapp-|sk-|AIza)[A-Za-z0-9_-]{8,}\b/g, '[redacted]')
      .replace(/\b(api[_-]?key|access[_-]?token|token|secret|password)\s*[:=]\s*[^\s,;'"&]+/gi, '$1=[redacted]')
      .replace(/\s{2,}/g, ' ')
      .trim();
    if (!cleaned) cleaned = '操作失败，请稍后重试。';
    else if (!localized) cleaned = `操作失败：${cleaned}`;
    text = cleaned;
  }
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(0, maxChars - 1))}…`;
}
