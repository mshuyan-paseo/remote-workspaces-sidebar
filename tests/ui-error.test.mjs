/**
 * Unit coverage for the single display funnel shared/ui-error.ts (dispatch 139
 * extension). Semantics locked identical to paseo-mobile-file-open: fs codes →
 * Chinese, absolute paths redacted (quoted whole; unquoted across spaces),
 * credentials redacted, unknown non-Chinese gains 操作失败：, redact-before-cap,
 * idempotent, transport wrapping stripped, normal URLs / MIME / slash prose safe.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatUiError, MAX_UI_ERROR_CHARS } from '../shared/ui-error.ts';

const FS = {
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

function assertFunnel(raw, expected, label) {
  const once = formatUiError(raw);
  assert.equal(once, expected, `${label}: first pass`);
  assert.equal(formatUiError(once), expected, `${label}: idempotent`);
  assert.ok(once.length <= MAX_UI_ERROR_CHARS, `${label}: capped`);
}

test('ui-error: Node fs error codes map to Chinese, never leaking the path', () => {
  const shapes = [
    ['EACCES', `EACCES: permission denied, open 'E:\\公司 私有目录\\机密 录音.mp3'`],
    ['EPERM', `EPERM: operation not permitted, open 'E:\\private\\secret.mp3'`],
    ['EBUSY', `EBUSY: resource busy or locked, open 'D:\\work\\locked 文档.docx'`],
    ['ENOENT', `ENOENT: no such file or directory, open '/home/zhangsan/private/gone.mp3'`],
    ['EMFILE', `EMFILE: too many open files, open 'E:\\music\\a.mp3'`],
    ['ENFILE', `ENFILE: file table overflow, open 'E:\\music\\a.mp3'`],
    ['EIO', `EIO: i/o error, read`],
    ['EISDIR', `EISDIR: illegal operation on a directory, read`],
    ['ENOTDIR', `ENOTDIR: not a directory, open 'E:\\file.txt\\child.mp3'`],
  ];
  for (const [code, message] of shapes) {
    assertFunnel(new Error(message), FS[code], code);
    const out = formatUiError(message);
    for (const forbidden of ['E:\\', 'D:\\', '/home/', '私有', '机密', 'zhangsan', code]) {
      assert.ok(!out.includes(forbidden), `${code}: must not leak ${forbidden}: ${out}`);
    }
  }
  assertFunnel(new Error(`RPC read failed: EBUSY: resource busy or locked, open 'E:\\私有\\locked.mp3'`), FS.EBUSY, 'host-prefixed');
  for (const message of [`ELOOP: too many symbolic links, open 'E:\\loop\\a.mp3'`, `UNKNOWN: unknown error, open 'E:\\私有\\x.mp3'`]) {
    assertFunnel(new Error(message), '读取文件失败，请稍后重试或使用其他应用打开。', 'generic');
  }
});

test('ui-error: unquoted absolute paths with spaces are fully redacted (R1 semantics)', () => {
  const cases = [
    ['failed reading C:\\Users\\bob smith\\My Docs\\a.txt now', ['bob smith', 'My Docs', 'a.txt', 'C:\\', 'smith\\']],
    ['bad /home/bob/x y.txt', ['y.txt', '/home/', 'bob']],
    ['读取失败 D:\\工作 文档\\项目 报告\\最终 版.pdf 请重试', ['工作 文档', '项目 报告', '最终 版', 'D:\\', '.pdf']],
    ['open C:\\a b\\c.txt and /home/x y/z.md failed', ['a b', 'c.txt', 'y/z.md', 'C:\\', '/home/']],
    ['cannot access \\\\fileserver\\share name\\dir file.txt now', ['fileserver', 'share name', 'dir file', 'file.txt']],
    ['failed file:///E:/my docs/a b.txt', ['my docs', 'a b.txt', 'file://']],
    ['open E:/Users/bob smith/x.txt failed', ['bob smith', 'x.txt', 'E:/']],
    [`open 'E:\\Users\\张三\\My Documents\\secret plan.mp3'`, ['张三', 'secret plan', 'My Documents']],
  ];
  for (const [raw, forbidden] of cases) {
    const out = formatUiError(new Error(raw));
    for (const f of forbidden) assert.ok(!out.includes(f), `must redact ${f}: ${out}`);
    assert.equal(formatUiError(out), out, `idempotent: ${raw}`);
    assert.ok(out.length <= MAX_UI_ERROR_CHARS);
  }
});

test('ui-error: credentials redacted, unknown gains Chinese prefix, Chinese passes through', () => {
  const secret = 'ghp_' + 'Z'.repeat(24);
  const raw = `boom\nhttps://alice:hunter2@relay.example/file?token=secret123 Bearer abcdefghij12345 ${secret} api_key=mysecret`;
  const out = formatUiError(new Error(raw));
  assert.ok(!out.includes('\n'));
  for (const f of ['hunter2', 'secret123', 'abcdefghij12345', secret, 'mysecret']) assert.ok(!out.includes(f), `redact ${f}: ${out}`);
  assert.ok(out.startsWith('操作失败：'), out);
  assert.equal(formatUiError(out), out);
  // Plugin Chinese prose is untouched (no prefix, no rewrite).
  for (const zh of ['目标主机当前离线，无法执行移除操作。', '设置已在别处修改，本次更改未保存，请重试', '将同时停止 2 个正在运行/等待中的代理。']) {
    assert.equal(formatUiError(zh), zh, `must not touch: ${zh}`);
  }
  assert.equal(formatUiError(''), '操作失败，请稍后重试。');
  assert.equal(formatUiError(null), '操作失败，请稍后重试。');
});

test('ui-error: transport wrapping stripped; normal URLs / MIME / slash prose safe', () => {
  assert.equal(
    formatUiError(new Error('Request failed: 主机拒绝了移除 requestType=project.remove code=RWS_TARGET_REJECTED')),
    '主机拒绝了移除',
  );
  assert.equal(formatUiError(new Error('[RWS_ROUTE_UNAVAILABLE] 路由不可用')), '路由不可用');
  const url = formatUiError('Fetch failed for https://example.com/a/b?sig=abc');
  assert.ok(url.includes('https://example.com/a/b?[redacted]'), url);
  assert.ok(formatUiError('audio/mpeg').includes('audio/mpeg'));
  assert.equal(formatUiError('输入/输出 and/or audio/mpeg'), '输入/输出 and/or audio/mpeg');
  const mixed = formatUiError('open C:\\a b\\c.txt https://example.com/docs');
  assert.ok(mixed.includes('https://example.com/docs'), mixed);
  assert.ok(!mixed.includes('c.txt'), mixed);
});

test('ui-error: RWS-03 email sweep masks ordinary email addresses in every display message (unknown, Chinese prose, list, boundary) with no plain address leak', () => {
  const addresses = [
    'alice@example.com',
    'first.last+tag@sub.example.org',
    'user_name@corp.example.cn',
    'tiny.tester@b.co',
  ];
  for (const address of addresses) {
    for (const raw of [
      `request failed for ${address} while syncing`,
      `同步失败，请联系 ${address} 处理`,
      `boom (${address})`,
    ]) {
      const out = formatUiError(raw);
      assert.ok(!out.includes(address), `plain address must never leak (${raw}): ${out}`);
      assert.ok(!out.includes(address.split('@')[0]), `local part must not leak (${raw}): ${out}`);
      assert.ok(out.includes('[邮箱已隐藏]'), `masked with the shared email placeholder (${raw}): ${out}`);
      assert.equal(formatUiError(out), out, 'email-masked display text stays idempotent');
      assert.ok(out.length <= MAX_UI_ERROR_CHARS);
    }
  }
  // Multiple addresses in one diagnostic are all masked.
  const multi = formatUiError('mail owner@example.com and backup@example.net failed');
  for (const raw of ['owner@example.com', 'backup@example.net', 'owner', 'backup']) {
    assert.ok(!multi.includes(raw), `multi-address ${raw}: ${multi}`);
  }
  assert.equal(multi.split('[邮箱已隐藏]').length - 1, 2, 'both ordinary addresses are masked');
  // Path/credential/email funnel composes and remains bounded before truncation.
  const combined = formatUiError(`open 'C:\\私有 目录\\a.txt' for user@example.com with api_key=mysecret ${'neutral '.repeat(40)}`);
  for (const leaked of ['私有 目录', 'C:\\', 'a.txt', 'user@example.com', 'user', 'mysecret']) {
    assert.ok(!combined.includes(leaked), `combined funnel must hide ${leaked}: ${combined}`);
  }
  assert.ok(combined.includes('[邮箱已隐藏]') && combined.includes('[redacted]'));
  assert.ok(combined.length <= MAX_UI_ERROR_CHARS);
});

test('ui-error: redaction precedes truncation across the 300-char boundary', () => {
  // D144-N: neutral repeated words keep this a real post-redaction truncation case
  // (a single 280-char alphanumeric run is itself masked as a credential-like secret).
  const long = 'neutral '.repeat(35) + ' open C:\\私有 目录\\' + 'q'.repeat(200) + ' 文件.mp3';
  const out = formatUiError(long);
  assert.ok(out.length <= MAX_UI_ERROR_CHARS, `capped: ${out.length}`);
  for (const f of ['私有 目录', 'C:\\', '.mp3', 'qqqq']) assert.ok(!out.includes(f), `no fragment: ${f}`);
  assert.equal(formatUiError(out), out);
});

test('ui-error: a plain object carrying a string message is extracted, not stringified', () => {
  assert.equal(formatUiError({ message: 'daemon offline' }), '操作失败：daemon offline');
  assert.equal(formatUiError({ message: "EACCES: permission denied, open 'E:\\私有\\x.mp3'" }), '权限不足，无法读取此文件，请检查文件权限后重试。');
  assert.equal(formatUiError({ message: '设置已在别处修改' }), '设置已在别处修改');
});
