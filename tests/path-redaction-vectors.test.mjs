/**
 * Unified private-text acceptance vectors (dispatch 139 supplement; synced from
 * the 144-M master with 237 vectors, dispatch 144-N).
 *
 * The synthetic samples live IN this repo (tests/path-redaction-vectors.json) —
 * no runtime reference to any file outside the repo. Every vector is exercised:
 *   - plain vectors run through THIS repo's real display funnel `formatUiError`,
 *     which keeps two documented RWS behaviours the generic vectors do not model:
 *       * Node fs error codes are classified BEFORE redaction into fixed Chinese
 *         prose (REQ-06 / RWS-Z2-01) — the mapped Chinese must be exact, and every
 *         mustNotContain sentinel must still be absent;
 *       * the historical credential placeholder is `[redacted]` (configured on the
 *         shared module), so placeholder-bearing mustContain entries are compared
 *         after normalising that placeholder to the generic `[REDACTED]`.
 *   - vectors carrying explicit `options` target the shared module's optional
 *     modes (homeDirs / mode home / redactEmails), so they run against
 *     `redactPrivateText` with exactly those options.
 *   - RWS-03 / 207-B: the RWS display funnel now opts into email masking too, so
 *     the shared-default `email-default-kept` vector is verified against the
 *     shared module's default (email masking off unless opted in) while the RWS
 *     funnel is separately asserted to hide that ordinary address.
 * Long prefixes use neutral repeated words rather than one >=32-char alphanumeric
 * run, so the 300-char boundary is genuinely crossed after redaction and no path
 * fragment leaks (redaction precedes truncation). Full-width punctuation
 * (，。；：！？、) remains a HARD path boundary.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { formatUiError, MAX_UI_ERROR_CHARS } from '../shared/ui-error.ts';
import { redactPrivateText } from '../shared/private-text-redaction.ts';

const CAP = MAX_UI_ERROR_CHARS;
const funnel = (s) => formatUiError(s);
const vectors = JSON.parse(readFileSync(new URL('./path-redaction-vectors.json', import.meta.url), 'utf8')).vectors;

// REQ-06 / RWS-Z2-01: fs error codes map to fixed Chinese before any redaction.
const FS_EXPECTED = {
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
const FS_GENERIC = '读取文件失败，请稍后重试或使用其他应用打开。';
const FS_CODE_RE = /(?:^|[^A-Za-z])(E[A-Z]{2,}|UNKNOWN):/;
function fsMapped(raw) {
  const match = FS_CODE_RE.exec(raw);
  if (!match) return null;
  return Object.hasOwn(FS_EXPECTED, match[1]) ? FS_EXPECTED[match[1]] : FS_GENERIC;
}
const normalizePlaceholder = (text) => text.replaceAll('[redacted]', '[REDACTED]');
const sharedWithOptions = (input, options) => redactPrivateText(input, { ...options, maxLength: CAP, truncationMarker: '…' });
// 派单 228-M：母版新增 PEM 私钥整块向量，其中 3 条无 options 的保留/CRLF 向量直接锁定共享模块
// 原始换行输出。RWS 显示漏斗 formatUiError 既有的仓内语义是“先单行化、再空白压缩、严格 300 字
// 截断”，因此对这三条：先在共享模块原文上逐项核验母版 mustNotContain/mustContain/幂等，
// 再断言漏斗输出精确等于同一脱敏结果的单行化 + 300 字截断视图（占位符按本仓历史归一比对）。
const PARSED_RAW_PEM_228M = new Set([
  'd228m-pem-rsa-private-key-crlf',
  'd228m-pem-certificate-preserved',
  'd228m-pem-public-keys-preserved',
]);
// 229-1 U1 added two physical-newline vectors. The shared master preserves line structure;
// RWS formatUiError is a documented single-line display funnel (it folds CR/LF/TAB before
// redaction), so verify the exact master output/privacy on raw text, then verify the real
// single-line funnel still leaks nothing, stays capped and is idempotent.
const MASTER_RAW_MULTILINE_229 = new Set([
  'd229-u1-quote-unpaired-middle-line',
  'd229-u1-domain-literal-unclosed-to-line-end',
]);

// R141 r15 physical-newline boundary vectors: the shared master preserves the newline boundary and the
// raw mustContain tokens around it. RWS formatUiError is a documented single-line display funnel that
// folds CR/LF/TAB BEFORE redaction, so these five vectors become strictly MORE masked through the real
// funnel: the URL credential merges across the former newline to the final @github.com host, and the
// folded quoted mention "@alice" is masked whole. Pin the exact stronger normalized outputs (raw
// mustNotContain and idempotence/cap assertions still run) instead of demanding the pre-fold tokens.
const RWS_FOLDED_MASKED_EXPECTATIONS = new Map([
  ['r141r8-contract-c-json-block-newline-stop', '操作失败：https://[REDACTED]@github.com'],
  ['r141r8-contract-c-bracket-container-newline-stop', '操作失败：[https://[REDACTED]@github.com'],
  ['r141r8-contract-c-brace-container-newline-stop', '操作失败：{url: https://[REDACTED]@github.com'],
  ['r141r13-x-c04', '操作失败：[邮箱已隐藏]"'],
  ['r141r14-req3-keep-newline', '操作失败：[邮箱已隐藏]"'],
]);

const PATH_START = /(?:[A-Za-z]:[\\/]|\\\\|file:\/\/|(?<![\/:\w])\/[A-Za-z0-9])/;
function pathOffset(input) {
  const m = PATH_START.exec(input);
  return m ? m.index : -1;
}
function longPrefix(input) {
  const off = pathOffset(input);
  const len = off >= 0 ? Math.max(0, CAP - 6 - off) : CAP;
  // Neutral repeated words (never a >=32-char alphanumeric run, which the shared
  // credential heuristic would mask) so the prefix survives redaction intact.
  return 'neutral '.repeat(Math.ceil(len / 8)) + (off >= 0 ? ' ' : '');
}

for (const v of vectors) {
  test(`path-vector ${v.id}: base obeys repo funnel or explicit shared options, idempotent`, () => {
    if (v.options) {
      const out = redactPrivateText(v.input, v.options);
      for (const f of v.mustNotContain) assert.ok(!out.includes(f), `${v.id}: must not contain ${f}: ${out}`);
      for (const c of v.mustContain) assert.ok(out.includes(c), `${v.id}: must contain ${c}: ${out}`);
      assert.equal(redactPrivateText(out, v.options), out, `${v.id}: idempotent with its options`);
      return;
    }
    if (v.id === "email-default-kept") {
      // Shared module default (no redactEmails option) keeps the address by design.
      const sharedDefault = redactPrivateText(v.input);
      for (const f of v.mustNotContain) assert.ok(!sharedDefault.includes(f), `${v.id}: shared default must not contain ${f}: ${sharedDefault}`);
      for (const c of v.mustContain) assert.ok(sharedDefault.includes(c), `${v.id}: shared default must contain ${c}: ${sharedDefault}`);
      // RWS display funnel opts into email masking, so the ordinary address never leaks there.
      const out = funnel(v.input);
      for (const f of v.mustNotContain) assert.ok(!out.includes(f), `${v.id}: RWS funnel must not contain ${f}: ${out}`);
      assert.ok(out.includes("[邮箱已隐藏]"), `${v.id}: RWS funnel masks the ordinary email: ${out}`);
      assert.ok(!out.includes("sentinel.person@example.invalid"), `${v.id}: RWS funnel never keeps a plain email: ${out}`);
      assert.equal(funnel(out), out, `${v.id}: RWS funnel idempotent`);
      assert.ok(out.length <= CAP, `${v.id}: capped (${out.length})`);
      return;
    }
    if (MASTER_RAW_MULTILINE_229.has(v.id)) {
      const raw = redactPrivateText(v.input);
      for (const f of v.mustNotContain) assert.ok(!raw.includes(f), `${v.id}: master must not contain ${f}: ${raw}`);
      for (const c of v.mustContain) assert.ok(raw.includes(c), `${v.id}: master must contain ${c}: ${raw}`);
      assert.equal(redactPrivateText(raw), raw, `${v.id}: master idempotent`);
      const out = funnel(v.input);
      for (const f of v.mustNotContain) assert.ok(!out.includes(f), `${v.id}: funnel must not contain ${f}: ${out}`);
      assert.equal(funnel(out), out, `${v.id}: single-line funnel idempotent`);
      assert.ok(out.length <= CAP, `${v.id}: funnel capped (${out.length})`);
      return;
    }
    if (PARSED_RAW_PEM_228M.has(v.id)) {
      const raw = redactPrivateText(v.input);
      for (const f of v.mustNotContain) assert.ok(!raw.includes(f), `${v.id}: shared raw must not contain ${f}: ${raw}`);
      for (const c of v.mustContain) assert.ok(raw.includes(c), `${v.id}: shared raw must contain ${c}: ${raw}`);
      assert.equal(redactPrivateText(raw), raw, `${v.id}: shared raw idempotent`);
      const out = funnel(v.input);
      for (const f of v.mustNotContain) assert.ok(!out.includes(f), `${v.id}: RWS funnel must not contain ${f}: ${out}`);
      assert.ok(out.length <= CAP, `${v.id}: RWS funnel capped (${out.length})`);
      const singleLine = raw.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
      const displayExpected = `操作失败：${normalizePlaceholder(singleLine)}`;
      const visibleExpected = displayExpected.length > CAP ? `${displayExpected.slice(0, CAP - 1)}…` : displayExpected;
      assert.equal(normalizePlaceholder(out), visibleExpected, `${v.id}: RWS funnel is the capped single-line view of the shared-redacted text`);
      assert.equal(funnel(out), out, `${v.id}: RWS funnel idempotent`);
      return;
    }
    const out = funnel(v.input);
    for (const f of v.mustNotContain) assert.ok(!out.includes(f), `${v.id}: must not contain ${f}: ${out}`);
    const mapped = fsMapped(v.input);
    if (mapped !== null) {
      assert.equal(out, mapped, `${v.id}: repo fs mapping wins and the private payload is gone`);
      assert.equal(funnel(out), out, `${v.id}: idempotent`);
      assert.ok(out.length <= CAP, `${v.id}: capped (${out.length})`);
      return;
    }
    const normalized = normalizePlaceholder(out);
    if (RWS_FOLDED_MASKED_EXPECTATIONS.has(v.id)) {
      assert.equal(normalized, RWS_FOLDED_MASKED_EXPECTATIONS.get(v.id), `${v.id}: folded single-line funnel pins the strictly stronger masked output`);
      assert.equal(funnel(out), out, `${v.id}: idempotent`);
      assert.ok(out.length <= CAP, `${v.id}: capped (${out.length})`);
      return;
    }
    for (const c of v.mustContain) assert.ok(normalized.includes(normalizePlaceholder(c)), `${v.id}: must contain ${c}: ${out}`);
    assert.equal(funnel(out), out, `${v.id}: idempotent`);
    assert.ok(out.length <= CAP, `${v.id}: capped (${out.length})`);
  });

  test(`path-vector ${v.id}: long prefix crosses the ${CAP}-char boundary, no fragment leaks`, () => {
    const input = longPrefix(v.input) + v.input;
    const out = v.options ? sharedWithOptions(input, v.options) : funnel(input);
    for (const f of v.mustNotContain) assert.ok(!out.includes(f), `${v.id}: long must not contain ${f}: ${out}`);
    assert.ok(out.length <= CAP, `${v.id}: long capped (${out.length})`);
    const again = v.options ? sharedWithOptions(out, v.options) : funnel(out);
    assert.equal(again, out, `${v.id}: long idempotent`);
  });
}

// Static anchors with literal names (bindable in REQUIREMENTS.md); the dynamic loop
// above covers all synced vectors, these pin the two key rules explicitly.
test('path-redaction anchor: full-width punctuation hard boundary keeps guidance (win-cjk-guidance)', () => {
  const out = funnel('无法读取 E:\\私有目录\\a.txt，请检查权限后重试');
  assert.ok(!out.includes('私有目录') && !out.includes('a.txt'), out);
  assert.ok(out.includes('无法读取') && out.includes('请检查权限后重试'), out);
  assert.equal(funnel(out), out);
});

test('path-redaction anchor: long prefix crosses the cap boundary with no fragment (win-unquoted-space)', () => {
  const input = 'failed reading C:\\Users\\bob smith\\My Docs\\a.txt now';
  const out = funnel(longPrefix(input) + input);
  for (const f of ['bob', 'smith', 'My Docs', 'a.txt']) assert.ok(!out.includes(f), out);
  assert.ok(out.length <= CAP, `capped: ${out.length}`);
  assert.equal(funnel(out), out);
});
