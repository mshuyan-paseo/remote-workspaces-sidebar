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
