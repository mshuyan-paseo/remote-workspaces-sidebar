/**
 * Single authoritative DISPLAY funnel for user-visible error/warning text
 * (dispatch 139 extension; rewired to the shared private-text authority by
 * dispatch 144-N). Semantics stay aligned with paseo-mobile-file-open's
 * `sanitizeUiErrorMessage`:
 *   1. Node fs error codes → friendly Chinese (the daemon passes fs errors verbatim);
 *   2. unknown text → single-line, then ALL path / credential / URL-query redaction
 *      is delegated to `shared/private-text-redaction.ts` (the synced fleet master),
 *      followed by this repo's whitespace compaction and strict length cap
 *      (redaction ALWAYS precedes truncation);
 *   3. unknown non-Chinese text gains the `操作失败：` explanation; already-Chinese text
 *      (the plugin's own prose, or a previous funnel pass) passes through unchanged, so
 *      the funnel is idempotent and safe to apply at every display exit.
 *
 * This file keeps only RWS-specific behaviour: the fs-code → Chinese table,
 * transport-wrapper stripping, the `操作失败：` prefix, whitespace compaction, the
 * 300-char cap (`…`) and the historical placeholders (`[路径已隐藏]`, `[redacted]`).
 * It carries no path or credential regex of its own.
 *
 * Display-only: judgment helpers that depend on the RAW error text
 * (isTransportDisconnectedError / removalErrorCodeOf / cleanRemovalErrorText's transport
 * stripping) run BEFORE this funnel; functional paths the user must see (workspace /
 * project directories) are never passed through here. Pure TypeScript: no DOM, React
 * Native, or Paseo imports, so it runs in the client bundle and `node --test` alike.
 */
import { redactPrivateText } from "./private-text-redaction.ts";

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
const CREDENTIAL_PLACEHOLDER = '[redacted]';
/** RWS display configuration of the shared authority (placeholders kept from dispatch 139). */
const DISPLAY_REDACTION = {
  mode: 'all',
  placeholder: PATH_PLACEHOLDER,
  homePlaceholder: PATH_PLACEHOLDER,
  credentialPlaceholder: CREDENTIAL_PLACEHOLDER,
  // RWS-03 / 207-B email sweep: every ordinary e-mail address in free-form
  // diagnostic/display text must be masked here too (no plain-mail leak).
  redactEmails: true,
  emailPlaceholder: '[邮箱已隐藏]',
} as const;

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
    // Shared authority: path → credential → email → whitespace compaction,
    // Chinese prefix and strict cap (redaction precedes truncation).
    let cleaned = redactPrivateText(singleLine, DISPLAY_REDACTION)
      .replace(/\s{2,}/g, ' ')
      .trim();
    if (!cleaned) cleaned = '操作失败，请稍后重试。';
    // 229-1: a leading Chinese word glued to an address can be swallowed with the span, so
    // the first pass may now start with a placeholder. Add the generic Chinese explanation
    // unless the raw text AND the cleaned result both stay Chinese; the prefixed result is a
    // fixed point on the next funnel pass.
    else if (!localized || !/^[\u4e00-\u9fff]/.test(cleaned)) cleaned = `操作失败：${cleaned}`;
    text = cleaned;
  }
  // Final pass applies the shared strict cap (marker counted INSIDE maxChars);
  // re-running the funnel on redacted text is idempotent.
  return redactPrivateText(text, { ...DISPLAY_REDACTION, maxLength: maxChars, truncationMarker: '…' });
}
