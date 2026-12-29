/**
 * D144-N redaction regressions for remote-workspaces-sidebar.
 *
 * The UI funnel `formatUiError` (shared/ui-error.ts) and the shared connection
 * log funnel `redactAndCapLog` (server/log-sanitize.ts, relocated from the retired local-daemon module in R222) are the
 * production exits. Both delegate private-text handling to the synced
 * shared/private-text-redaction.ts module; these cases feed the shapes the old
 * repo regexes leaked: spaced paths (`Program Files (x86)`), apostrophe paths,
 * and a prefix-glued credential (`PGPASSWORD=…`).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatUiError, MAX_UI_ERROR_CHARS } from '../shared/ui-error.ts';
import { createSanitizedSdkLogger, redactAndCapLog } from '../server/log-sanitize.ts';

test('D144-N: formatUiError hides spaced/apostrophe paths and prefixed credentials, keeping the reason (idempotent, capped)', () => {
  const raw = "failed to launch C:\\Program Files (x86)\\Secret App\\bin\\run.exe now; custom failure at 'C:\\Users\\O'Brien\\My Docs\\annual report.txt'; PGPASSWORD=syntheticPGPASS123 rejected";
  const out = formatUiError(new Error(raw));
  // R98 母版按隐私优先把分号续接的空格路径并入同一脱敏跨度：本样例中紧夹在两条路径之间的
  // "custom failure at " 随跨度一起遮为 [路径已隐藏]，不再作为独立诊断字面量保留。
  // 不属于路径跨度的独立诊断正文仍原样保留（本用例末尾正控）。
  for (const marker of ['操作失败：failed to launch', 'rejected', 'PGPASSWORD=[redacted]', '[路径已隐藏]']) {
    assert.ok(out.includes(marker), `display keeps ${marker}: ${out}`);
  }
  assert.ok(!out.includes('custom failure at'), `display R98 absorbs the path-sandwiched continuation into [路径已隐藏]: ${out}`);
  for (const secret of ['Program Files', 'x86', 'Secret App', 'run.exe', "O'Brien", 'My Docs', 'annual report.txt', 'syntheticPGPASS123', 'C:\\', 'PGPASSWORD=syntheticPGPASS123']) {
    assert.ok(!out.includes(secret), `display must not leak ${secret}: ${out}`);
  }
  assert.ok(out.length <= MAX_UI_ERROR_CHARS, `capped: ${out.length}`);
  assert.equal(formatUiError(out), out, 'idempotent on the second display pass');

  // R98 对照：未夹在路径跨度之间的独立诊断保持字面量、首尾与幂等性。
  const standalone = 'custom failure at step 4; rejected';
  const standaloneShown = formatUiError(standalone);
  assert.equal(standaloneShown, `操作失败：${standalone}`, 'R98 keeps standalone diagnostic text verbatim');
  assert.ok(standaloneShown.length <= MAX_UI_ERROR_CHARS);
  assert.equal(formatUiError(standaloneShown), standaloneShown, 'standalone display is idempotent');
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
  ['SMTP rejected alice@example.com-please', '操作失败：SMTP rejected [邮箱已隐藏]', 'SMTP rejected [邮箱已隐藏]', ['alice', 'example.com', 'example', '-please']],
  ['alice@example.中国', '操作失败：[邮箱已隐藏]', '[邮箱已隐藏]', ['alice', 'example', '中国']],
  ['alice&bob@example.com', '操作失败：[邮箱已隐藏]', '[邮箱已隐藏]', ['alice', 'bob', 'example.com', 'example', '&bob']],
  ['"alice ops"@example.com', '操作失败：[邮箱已隐藏]', '[邮箱已隐藏]', ['alice', 'ops', 'example.com', 'example']],
  ['联系 alice@例子.公司失败', '联系 [邮箱已隐藏]', '联系 [邮箱已隐藏]', ['alice', '例子', '公司', '失败']],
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
  // 229-1 U1 (category C4): CJK prose glued to the right without a closed-set delimiter is
  // part of the masked span. The leading Chinese reason is preserved; the old tail 失败 is not.
  const cjkTail = formatUiError('联系 alice@例子.公司失败');
  assert.equal(cjkTail, '联系 [邮箱已隐藏]', 'glued CJK suffix is swallowed with the address span');
  assert.ok(cjkTail.startsWith('联系 '), 'the leading Chinese reason before the address is preserved');
  assert.ok(!cjkTail.includes('失败'), 'the old glued tail cannot survive');
  assert.equal(redactAndCapLog('联系 alice@例子.公司失败', 800, HOME_218B), '联系 [邮箱已隐藏]');
});

test('218-B RWS (229-1 U2): resource multipliers are masked while exact P2 package left-pad@1.3.0-rc stays readable', () => {
  const masks = ['[邮箱已隐藏]', '<REDACTED_EMAIL>', '[REDACTED]', '[redacted]'];
  for (const [input, logged, display] of [
    ['icon@2x.webp', '[邮箱已隐藏]', '操作失败：[邮箱已隐藏]'],
    ['Cannot decode icon@2x.webp', 'Cannot decode [邮箱已隐藏]', '操作失败：Cannot decode [邮箱已隐藏]'],
    ['left-pad@1.3.0-rc', 'left-pad@1.3.0-rc', '操作失败：left-pad@1.3.0-rc'],
    ['Cannot resolve package left-pad@1.3.0-rc from registry', 'Cannot resolve package left-pad@1.3.0-rc from registry', '操作失败：Cannot resolve package left-pad@1.3.0-rc from registry'],
  ]) {
    const shown = formatUiError(input);
    assert.equal(shown, display, `formatUiError exact output for ${input}`);
    assert.equal(formatUiError(shown), shown, `formatUiError idempotent for ${input}`);
    assert.equal(redactAndCapLog(input, 800, HOME_218B), logged, `redactAndCapLog(string) exact output for ${input}`);
    const asError = new Error(input);
    asError.stack = `Error: ${input}\n    at synthetic-218b`;
    assert.ok(redactAndCapLog(asError, 800, HOME_218B).includes(logged), `redactAndCapLog(Error) carries ${logged}`);
    if (logged.includes('[邮箱已隐藏]')) {
      assert.ok(shown.includes('[邮箱已隐藏]'), `formatUiError masks asset-shaped ${input}: ${shown}`);
      assert.ok(!shown.includes(input) && !logged.includes(input), `U2 asset ${input} cannot stay verbatim`);
      for (const token of input.split(/[ ]/).filter((part) => part.includes('@'))) {
        assert.ok(!shown.includes(token) && !logged.includes(token), `asset token ${token} leaked`);
      }
    } else {
      assert.ok(!shown.includes('[邮箱已隐藏]') && !logged.includes('[邮箱已隐藏]'), `exact P2 coordinate ${input} stays readable`);
      for (const mask of masks) {
        assert.ok(!shown.includes(mask), `formatUiError does not emit ${mask} for ${input}: ${shown}`);
      }
    }
  }
  for (const input of [
    'icon@2x.webp',
    'Cannot decode icon@2x.webp',
    'left-pad@1.3.0-rc',
    'Cannot resolve package left-pad@1.3.0-rc from registry',
  ]) {
    // Legacy boundary pin retained (updated by U2): asset-shaped multipliers never keep their
    // local part; exact package coordinates never emit any mask.
    const asset = input.includes('@2x.');
    if (asset) {
      assert.ok(formatUiError(input).includes('[邮箱已隐藏]'));
      assert.ok(!formatUiError(input).includes(input));
      assert.ok(!redactAndCapLog(input, 800, HOME_218B).includes(input));
      continue;
    }
    const keptDisplay = formatUiError(input);
    assert.equal(keptDisplay, `操作失败：${input}`, `formatUiError keeps exact P2 coordinate ${input}`);
    for (const mask of masks) assert.ok(!keptDisplay.includes(mask), `no mask for ${input}`);
    assert.equal(redactAndCapLog(input, 800, HOME_218B), input, `redactAndCapLog keeps ${input}`);
    const asError = new Error(input);
    asError.stack = `Error: ${input}\n    at synthetic-218b`;
    const errOut = redactAndCapLog(asError, 800, HOME_218B);
    assert.ok(errOut.includes(input), `redactAndCapLog(Error) keeps ${input}: ${errOut}`);
    for (const mask of masks) assert.ok(!errOut.includes(mask), `redactAndCapLog(Error) no mask ${mask} for ${input}`);
  }
});

// 派单 220-B 阶段二（220-M 定稿母版）：引号内含 @ 本地部、RFC 域字面量、新增已委派中文 TLD 尾词保留、
// 真实 .mov TLD 与 @2x 资源乘数区分；RWS 两个真实生产出口 formatUiError 与 redactAndCapLog 精确幂等。
const HOME_220M = 'C:/Users/synthetic-220m-home';
const EMAIL_CASES_220M = [
  ['"alice@example.com"@example.org', '[邮箱已隐藏]'],
  ['user@[192.168.1.1]', '[邮箱已隐藏]'],
  ['alice@example.网站优化', '[邮箱已隐藏]'],
  ['alice@example.mov', '[邮箱已隐藏]'],
];

test('220-M RWS: formatUiError and redactAndCapLog mask quoted-at, domain-literal, new CJK TLD suffix and real .mov TLD exactly and idempotently', () => {
  for (const [input, logged] of EMAIL_CASES_220M) {
    const display = `操作失败：${logged}`;
    const errorOut = `Error: ${logged}     at synthetic-220m`;
    assert.equal(formatUiError(input), display, `220-M formatUiError(string) exact output for ${input}`);
    assert.equal(formatUiError(new Error(input)), display, `220-M formatUiError(Error) exact output for ${input}`);
    assert.equal(redactAndCapLog(input, 800, HOME_220M), logged, `220-M redactAndCapLog(string) exact output for ${input}`);
    const asError = new Error(input);
    asError.stack = `Error: ${input}\n    at synthetic-220m`;
    assert.equal(redactAndCapLog(asError, 800, HOME_220M), errorOut, `220-M redactAndCapLog(Error) exact output for ${input}`);
    assert.ok(display.length <= MAX_UI_ERROR_CHARS, `220-M formatUiError bounded for ${input}`);
    assert.equal(formatUiError(display), display, `220-M formatUiError idempotent for ${input}`);
    assert.equal(formatUiError(new Error(display)), display, `220-M formatUiError(Error) idempotent for ${input}`);
    assert.equal(redactAndCapLog(logged, 800, HOME_220M), logged, `220-M redactAndCapLog(string) idempotent for ${input}`);
    assert.equal(redactAndCapLog(errorOut, 800, HOME_220M), errorOut, `220-M redactAndCapLog(Error output) idempotent for ${input}`);
  }
  // 229-1 U1 (category C4): .网站 is no longer a whitelisted TLD tail; the following glued CJK
  // prose word 优化 is swallowed with the span. Leading reason/text stays readable.
  assert.equal(formatUiError('alice@example.网站优化'), '操作失败：[邮箱已隐藏]');
  assert.ok(!formatUiError('alice@example.网站优化').includes('优化'), 'glued tail after .网站 is masked');
});

test('220-M RWS (229-1 U2): clip@2x.mov resource multiplier is masked and idempotent through formatUiError and redactAndCapLog', () => {
  const asset = 'clip@2x.mov';
  const display = '操作失败：[邮箱已隐藏]';
  const errorOut = 'Error: [邮箱已隐藏]     at synthetic-220m';
  assert.equal(formatUiError(asset), display, '229-1 U2 masks clip@2x.mov through formatUiError(string)');
  assert.equal(formatUiError(new Error(asset)), display, '229-1 U2 masks clip@2x.mov through formatUiError(Error)');
  assert.equal(redactAndCapLog(asset, 800, HOME_220M), '[邮箱已隐藏]', '229-1 U2 masks clip@2x.mov through redactAndCapLog(string)');
  const asError = new Error(asset);
  asError.stack = `Error: ${asset}\n    at synthetic-220m`;
  assert.equal(redactAndCapLog(asError, 800, HOME_220M), errorOut, '229-1 U2 masks clip@2x.mov through redactAndCapLog(Error)');
  assert.equal(formatUiError(display), display, 'formatUiError idempotent on masked clip display');
  assert.equal(formatUiError(new Error(display)), display, 'formatUiError(Error) idempotent on masked clip display');
  assert.equal(redactAndCapLog('[邮箱已隐藏]', 800, HOME_220M), '[邮箱已隐藏]', 'redactAndCapLog idempotent on masked clip');
  assert.equal(redactAndCapLog(errorOut, 800, HOME_220M), errorOut, 'redactAndCapLog idempotent on masked clip Error output');
  assert.ok(display.includes('[邮箱已隐藏]') && errorOut.includes('[邮箱已隐藏]'), 'U2 masks clip@2x.mov as non-P2 asset');
  for (const leak of ['clip', '@2x', 'mov']) assert.ok(!display.includes(leak) && !errorOut.includes(leak), `clip asset fragment leaked: ${leak}`);
});

// 派单 224-M（共享母版邮箱脱敏默认遮蔽 + 三类整域名例外）：混写变音符 IDN、版本前缀真实 TLD、
// 预发布词表外的真实 TLD、com1 类数字尾标签一律整封遮蔽；完整版本、资源扩展名、数字密度资源名与非邮箱令牌保持原样。
const HOME_224M = 'C:/Users/synthetic-224m-home';
const EMAIL_CASES_224M = [
  ['alice@example.vermögensberater', '[邮箱已隐藏]'],
  ['alice@example.vermögensberatung.', '[邮箱已隐藏]'],
  ['alice@v1.2.3-rc.example.com', '[邮箱已隐藏]'],
  ['SMTP rejected alice@v2.0.0-beta.example.com.', 'SMTP rejected [邮箱已隐藏]'],
  ['pkg@1.2.3-rc.dev', '[邮箱已隐藏]'],
  ['pkg@1.2.3-rc.next', '[邮箱已隐藏]'],
  ['alice@v1.2.3-rc.example.zip', '[邮箱已隐藏]'],
  ['alice@example.com1', '[邮箱已隐藏]'],
  ['SMTP rejected alice@example.com1.', 'SMTP rejected [邮箱已隐藏]'],
  ['contact alice@example.co1m now', 'contact [邮箱已隐藏] now'],
  ['contact alice@example.com2024年', 'contact [邮箱已隐藏]'],
  ['alice@example.com1-please', '[邮箱已隐藏]'],
];

test('224-M RWS: default-masked mixed IDN, version-prefixed real TLD and digit-suffix labels are masked whole and idempotently', () => {
  for (const [input, logged] of EMAIL_CASES_224M) {
    const display = `操作失败：${logged}`;
    const errorOut = `Error: ${logged}     at synthetic-224m`;
    assert.equal(formatUiError(input), display, `224-M formatUiError(string) exact output for ${input}`);
    assert.equal(formatUiError(new Error(input)), display, `224-M formatUiError(Error) exact output for ${input}`);
    assert.equal(redactAndCapLog(input, 800, HOME_224M), logged, `224-M redactAndCapLog(string) exact output for ${input}`);
    const asError = new Error(input);
    asError.stack = `Error: ${input}\n    at synthetic-224m`;
    assert.equal(redactAndCapLog(asError, 800, HOME_224M), errorOut, `224-M redactAndCapLog(Error) exact output for ${input}`);
    assert.ok(!logged.includes(input), `224-M no raw address survives for ${input}: ${logged}`);
    assert.equal(formatUiError(display), display, `224-M formatUiError idempotent for ${input}`);
    assert.equal(formatUiError(new Error(display)), display, `224-M formatUiError(Error) idempotent for ${input}`);
    assert.equal(redactAndCapLog(logged, 800, HOME_224M), logged, `224-M redactAndCapLog(string) idempotent for ${input}`);
    assert.equal(redactAndCapLog(errorOut, 800, HOME_224M), errorOut, `224-M redactAndCapLog(Error output) idempotent for ${input}`);
  }
});

test('224-M RWS (229-1 U2): asset/non-P2 forms are masked; exact P2 versions stay verbatim', () => {
  const masks = ['[邮箱已隐藏]', '<REDACTED_EMAIL>', '[REDACTED]', '[redacted]'];
  for (const input of [
    'report@example.docx',
    'photo@1.5x.png',
    'clip@2x.mov',
    'data@2x.map',
    'icon@example.woff2',
    'actions/checkout@v4.1.1',
    'alice@example.c',
    'alice@example.com1.2',
  ]) {
    const display = '操作失败：[邮箱已隐藏]';
    const errorOut = 'Error: [邮箱已隐藏]     at synthetic-224m';
    assert.equal(formatUiError(input), display, `224-M U2 formatUiError masks ${input}`);
    assert.equal(formatUiError(new Error(input)), display, `224-M U2 formatUiError(Error) masks ${input}`);
    assert.equal(redactAndCapLog(input, 800, HOME_224M), '[邮箱已隐藏]', `224-M U2 log masks ${input}`);
    const asError = new Error(input);
    asError.stack = `Error: ${input}\n    at synthetic-224m`;
    assert.equal(redactAndCapLog(asError, 800, HOME_224M), errorOut, `224-M U2 log(Error) masks ${input}`);
    assert.ok(!formatUiError(input).includes(input) && !formatUiError(input).includes(input.split('@')[0]), `224-M U2 no prefix leak for ${input}`);
    assert.equal(formatUiError(display), display, `224-M U2 formatUiError idempotent on ${input}`);
    assert.equal(redactAndCapLog(errorOut, 800, HOME_224M), errorOut, `224-M U2 log idempotent on ${input}`);
  }
  for (const input of [
    'pkg@2.0.0-beta.1',
    'pkg@1.3.0-rc',
    'pkg@1.2.3',
    'left-pad@1.3.0-rc',
  ]) {
    const display = `操作失败：${input}`;
    const errorOut = `Error: ${input}     at synthetic-224m`;
    assert.equal(formatUiError(input), display, `224-M formatUiError keeps ${input}`);
    assert.equal(formatUiError(new Error(input)), display, `224-M formatUiError(Error) keeps ${input}`);
    assert.equal(redactAndCapLog(input, 800, HOME_224M), input, `224-M redactAndCapLog(string) keeps ${input}`);
    const asError = new Error(input);
    asError.stack = `Error: ${input}\n    at synthetic-224m`;
    assert.equal(redactAndCapLog(asError, 800, HOME_224M), errorOut, `224-M redactAndCapLog(Error) keeps ${input}`);
    assert.equal(formatUiError(display), display, `224-M formatUiError idempotent on ${input}`);
    assert.equal(redactAndCapLog(errorOut, 800, HOME_224M), errorOut, `224-M redactAndCapLog idempotent on ${input}`);
    for (const mask of masks) {
      assert.ok(!display.includes(mask) && !errorOut.includes(mask), `224-M does not emit ${mask} for ${input}`);
    }
  }
});

// 派单 228-M（PEM 私钥整块脱敏）：合成假 PEM（非真实密钥），含不足 32 字末行 LU07IE5PVCA=；
// 闭合块含头/体/末行/尾整体替换为单个占位符；上游截断的未闭合块 fail-closed 吞并负载末行。
const HOME_228M = 'C:/Users/synthetic-228m-home';
const PEM_CLOSED_228M = [
  'key dump follows:',
  '-----BEGIN PRIVATE KEY-----',
  'U3ludGhldGljIFBFTSBmaXh0dXJlIGZvciBkaXNwYXRjaCAyMjgtTTsgTk9UIGEg',
  'LU07IE5PVCA=',
  '-----END PRIVATE KEY-----',
  'after kept',
].join('\n');
const PEM_UNCLOSED_228M = [
  'upload interrupted: -----BEGIN RSA PRIVATE KEY-----',
  'U3ludGhldGljIFBFTSBmaXh0dXJlIGZvciBkaXNwYXRjaCAyMjgtTTsgTk9UIGEg',
  'LU07IE5PVCA=',
].join('\n');

test('228-M RWS: formatUiError and redactAndCapLog mask whole PEM private-key blocks including short final lines and truncated tails', () => {
  const closedDisplay = '操作失败：key dump follows: [redacted] after kept';
  const closedLog = 'key dump follows: <REDACTED> after kept';
  const closedErrorLog = 'Error: key dump follows: <REDACTED> after kept     at synthetic-228m';
  const unclosedDisplay = '操作失败：upload interrupted: [redacted]';
  const unclosedLog = 'upload interrupted: <REDACTED>';
  assert.equal(formatUiError(PEM_CLOSED_228M), closedDisplay);
  assert.equal(formatUiError(new Error(PEM_CLOSED_228M)), closedDisplay);
  assert.equal(redactAndCapLog(PEM_CLOSED_228M, 800, HOME_228M), closedLog);
  const closedError = new Error(PEM_CLOSED_228M);
  closedError.stack = `Error: ${PEM_CLOSED_228M}\n    at synthetic-228m`;
  assert.equal(redactAndCapLog(closedError, 800, HOME_228M), closedErrorLog);
  assert.equal(formatUiError(PEM_UNCLOSED_228M), unclosedDisplay);
  assert.equal(redactAndCapLog(PEM_UNCLOSED_228M, 800, HOME_228M), unclosedLog);
  for (const [label, out] of [
    ['formatUiError(closed)', formatUiError(PEM_CLOSED_228M)],
    ['redactAndCapLog(closed)', closedLog],
    ['formatUiError(unclosed)', formatUiError(PEM_UNCLOSED_228M)],
    ['redactAndCapLog(unclosed)', unclosedLog],
  ]) {
    for (const leak of ['-----BEGIN', '-----END', 'PRIVATE KEY', 'U3ludGhldGlj', 'LU07IE5PVCA=']) {
      assert.ok(!out.includes(leak), `228-M ${label} must not leak ${leak}: ${out}`);
    }
  }
  assert.equal(formatUiError(closedDisplay), closedDisplay, '228-M formatUiError idempotent on closed PEM output');
  assert.equal(redactAndCapLog(closedLog, 800, HOME_228M), closedLog, '228-M redactAndCapLog idempotent on closed PEM output');
  assert.equal(formatUiError(unclosedDisplay), unclosedDisplay, '228-M formatUiError idempotent on truncated PEM output');
  assert.equal(redactAndCapLog(unclosedLog, 800, HOME_228M), unclosedLog, '228-M redactAndCapLog idempotent on truncated PEM output');
});

// 派单 228-M（SDK 诊断日志默认 pathMode "all"）：共享 SDK logger 的对象值与 msg 原文中
// 非主目录绝对路径（POSIX /etc /opt /var、C:\ProgramData、自定义盘符 D:\、UNC）统一隐藏，
// 主目录归一 `~`，普通诊断文本保持可读；入参全部为合成路径。
const SDK_HOME_228M = 'C:\\Users\\synthetic-228m-home';
const SDK_PATH_CASES_228M = [
  ['home', 'C:\\Users\\synthetic-228m-home\\cache\\state.json', '~', ['synthetic-228m-home', 'cache', 'state.json']],
  ['posix-etc', '/etc/synthetic-service.conf', '[路径已隐藏]', ['/etc/', 'synthetic-service.conf']],
  ['posix-opt', '/opt/synthetic-agent/config.yml', '[路径已隐藏]', ['/opt/', 'synthetic-agent', 'config.yml']],
  ['posix-var', '/var/lib/synthetic-cache/index.db', '[路径已隐藏]', ['/var/', 'synthetic-cache', 'index.db']],
  ['windows-program-data', 'C:\\ProgramData\\SyntheticVendor\\agent.cfg', '[路径已隐藏]', ['ProgramData', 'SyntheticVendor', 'agent.cfg']],
  ['custom-drive', 'D:\\CorpSecrets\\synthetic-deploy.txt', '[路径已隐藏]', ['CorpSecrets', 'synthetic-deploy.txt']],
  ['unc', '\\\\fileserver\\synthetic-share\\notes.txt', '[路径已隐藏]', ['fileserver', 'synthetic-share', 'notes.txt']],
];

test('228-M RWS: shared SDK logger hides non-home absolute paths by default while keeping home as ~ and plain prose', () => {
  for (const [label, rawPath, expected, forbidden] of SDK_PATH_CASES_228M) {
    const options = { homeDir: SDK_HOME_228M, now: () => 1_000_000, heartbeatMs: 0 };
    const objectLines = [];
    createSanitizedSdkLogger({ ...options, sink: (line) => objectLines.push(line) }).error({ probe: rawPath }, 'diagnostic probe');
    assert.deepEqual(objectLines, [`[sdk:error] diagnostic probe {"probe":${JSON.stringify(expected)}}`], `228-M ${label}: object value path hidden by default`);
    const messageLines = [];
    createSanitizedSdkLogger({ ...options, sink: (line) => messageLines.push(line) }).error({}, `diagnostic probe ${rawPath} tail-marker`);
    // R98 将 {} 纳入合法路径字符：纯消息模式末尾的 {} 与前面的路径归一/隐藏跨度合并，
    // 不再保留独立的对象占位尾缀；对象参数模式（上方 objectLines）仍精确保留 JSON 对象。
    assert.deepEqual(messageLines, [`[sdk:error] diagnostic probe ${expected}`], `228-M ${label}: R98 message-mode {} merges into the preceding path span while the raw path is hidden by default`);
    for (const line of [...objectLines, ...messageLines]) {
      for (const marker of forbidden) {
        assert.ok(!line.toLowerCase().includes(marker.toLowerCase()), `228-M ${label}: must not leak ${marker}: ${line}`);
      }
    }
  }
});
