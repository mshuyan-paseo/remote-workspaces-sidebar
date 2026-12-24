/**
 * D144-N redaction regressions for remote-workspaces-sidebar.
 *
 * The UI funnel `formatUiError` (shared/ui-error.ts) and the shared connection
 * log funnel `redactAndCapLog` (server/local-daemon-connection.ts) are the
 * production exits. Both delegate private-text handling to the synced
 * shared/private-text-redaction.ts module; these cases feed the shapes the old
 * repo regexes leaked: spaced paths (`Program Files (x86)`), apostrophe paths,
 * and a prefix-glued credential (`PGPASSWORD=…`).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatUiError, MAX_UI_ERROR_CHARS } from '../shared/ui-error.ts';
import { redactAndCapLog } from '../server/local-daemon-connection.ts';

test('D144-N: formatUiError hides spaced/apostrophe paths and prefixed credentials, keeping the reason (idempotent, capped)', () => {
  const raw = "failed to launch C:\\Program Files (x86)\\Secret App\\bin\\run.exe now; custom failure at 'C:\\Users\\O'Brien\\My Docs\\annual report.txt'; PGPASSWORD=syntheticPGPASS123 rejected";
  const out = formatUiError(new Error(raw));
  for (const marker of ['操作失败：failed to launch', 'custom failure at', 'rejected', 'PGPASSWORD=[redacted]', '[路径已隐藏]']) {
    assert.ok(out.includes(marker), `display keeps ${marker}: ${out}`);
  }
  for (const secret of ['Program Files', 'x86', 'Secret App', 'run.exe', "O'Brien", 'My Docs', 'annual report.txt', 'syntheticPGPASS123', 'C:\\', 'PGPASSWORD=syntheticPGPASS123']) {
    assert.ok(!out.includes(secret), `display must not leak ${secret}: ${out}`);
  }
  assert.ok(out.length <= MAX_UI_ERROR_CHARS, `capped: ${out.length}`);
  assert.equal(formatUiError(out), out, 'idempotent on the second display pass');
});

test('D144-N: redactAndCapLog hides home paths, emails and prefixed credentials in the final log line', () => {
  const home = "C:\\Users\\O'Brien";
  const raw = `connect failed: failed reading ${home}\\Private Docs\\Annual Report.txt; PGPASSWORD=syntheticPGPASS123 rejected; contact private.person@example.invalid for access`;
  const asError = new Error(raw);
  asError.stack = raw;
  for (const [value, label] of [[raw, 'string'], [asError, 'Error']]) {
    const out = redactAndCapLog(value, 800, home);
    assert.ok(!out.includes('\n') && !out.includes('\r'), `${label}: single line`);
    assert.ok(out.length <= 800, `${label}: bounded`);
    for (const marker of ['connect failed', 'failed reading', 'rejected', 'PGPASSWORD=<REDACTED>', 'for access', '~', '[邮箱已隐藏]']) {
      assert.ok(out.includes(marker), `${label}: log keeps ${marker}: ${out}`);
    }
    for (const secret of ["O'Brien", 'Private Docs', 'Annual Report.txt', 'syntheticPGPASS123', 'private.person@example.invalid', 'C:\\Users']) {
      assert.ok(!out.includes(secret), `${label}: log must not leak ${secret}: ${out}`);
    }
  }
});

// 派单 218-B：217-M 母版根治连字符后缀 / IDN / atext 特殊字符 / 带引号 local-part
// 与 CJK TLD 尾词吞并；RWS 两个生产出口 formatUiError 与 redactAndCapLog 精确锁定边界。
const HOME_218B = 'C:/Users/synthetic-218b-home';
const EMAIL_CASES_218B = [
  ['SMTP rejected alice@example.com-please', '操作失败：SMTP rejected [邮箱已隐藏]-please', 'SMTP rejected [邮箱已隐藏]-please', ['alice', 'example.com', 'example']],
  ['alice@example.中国', '操作失败：[邮箱已隐藏]', '[邮箱已隐藏]', ['alice', 'example', '中国']],
  ['alice&bob@example.com', '操作失败：[邮箱已隐藏]', '[邮箱已隐藏]', ['alice', 'bob', 'example.com', 'example', '&bob']],
  ['"alice ops"@example.com', '操作失败：[邮箱已隐藏]', '[邮箱已隐藏]', ['alice', 'ops', 'example.com', 'example']],
  ['联系 alice@例子.公司失败', '联系 [邮箱已隐藏]失败', '联系 [邮箱已隐藏]失败', ['alice', '例子', '公司']],
];

test('218-B RWS: formatUiError and redactAndCapLog mask hyphen-suffix, IDN, ampersand and quoted-local emails exactly', () => {
  for (const [input, display, logged, forbidden] of EMAIL_CASES_218B) {
    const shown = formatUiError(input);
    assert.equal(shown, display, `formatUiError exact output for ${input}`);
    assert.ok(shown.length <= MAX_UI_ERROR_CHARS, `formatUiError bounded for ${input}`);
    assert.equal(formatUiError(shown), shown, `formatUiError idempotent for ${input}`);
    const asString = redactAndCapLog(input, 800, HOME_218B);
    assert.equal(asString, logged, `redactAndCapLog(string) exact output for ${input}`);
    const asError = new Error(input);
    asError.stack = `Error: ${input}\n    at synthetic-218b`;
    const errOut = redactAndCapLog(asError, 800, HOME_218B);
    assert.ok(!errOut.includes('\n') && !errOut.includes('\r'), `redactAndCapLog(Error) single line for ${input}`);
    assert.ok(errOut.length <= 800, `redactAndCapLog(Error) bounded for ${input}`);
    assert.ok(errOut.includes(logged), `redactAndCapLog(Error) carries the exact redacted message for ${input}: ${errOut}`);
    for (const token of forbidden) {
      assert.ok(!shown.toLowerCase().includes(token.toLowerCase()), `formatUiError does not leak ${token} for ${input}: ${shown}`);
      assert.ok(!asString.toLowerCase().includes(token.toLowerCase()), `redactAndCapLog(string) does not leak ${token} for ${input}: ${asString}`);
      assert.ok(!errOut.toLowerCase().includes(token.toLowerCase()), `redactAndCapLog(Error) does not leak ${token} for ${input}: ${errOut}`);
    }
  }
  const cjkTail = formatUiError('联系 alice@例子.公司失败');
  assert.equal(cjkTail, '联系 [邮箱已隐藏]失败', 'CJK TLD boundary keeps the trailing prose word 失败');
  assert.ok(cjkTail.endsWith('失败'), 'the failure reason after the address is never swallowed');
  assert.equal(redactAndCapLog('联系 alice@例子.公司失败', 800, HOME_218B).endsWith('失败'), true);
});

test('218-B RWS: formatUiError and redactAndCapLog keep icon@2x.webp and left-pad@1.3.0-rc readable', () => {
  const masks = ['[邮箱已隐藏]', '<REDACTED_EMAIL>', '[REDACTED]', '[redacted]'];
  for (const input of [
    'icon@2x.webp',
    'Cannot decode icon@2x.webp',
    'left-pad@1.3.0-rc',
    'Cannot resolve package left-pad@1.3.0-rc from registry',
  ]) {
    const shown = formatUiError(input);
    assert.equal(shown, `操作失败：${input}`, `formatUiError keeps ${input}`);
    for (const mask of masks) {
      assert.ok(!shown.includes(mask), `formatUiError does not emit ${mask} for ${input}: ${shown}`);
    }
    assert.equal(redactAndCapLog(input, 800, HOME_218B), input, `redactAndCapLog(string) keeps ${input}`);
    const asError = new Error(input);
    asError.stack = `Error: ${input}\n    at synthetic-218b`;
    const errOut = redactAndCapLog(asError, 800, HOME_218B);
    assert.ok(errOut.includes(input), `redactAndCapLog(Error) keeps ${input}: ${errOut}`);
    for (const mask of masks) {
      assert.ok(!errOut.includes(mask), `redactAndCapLog(Error) does not emit ${mask} for ${input}: ${errOut}`);
    }
  }
});
