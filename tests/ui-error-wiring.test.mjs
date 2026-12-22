/**
 * Wiring lock (dispatch 139 extension): every user-visible error/warning exit in
 * the client must go through the repo's single display funnel `formatUiError`
 * (shared/ui-error.ts). A future `toast.error(err.message)` or raw inline error
 * that bypasses the funnel turns this test RED.
 *
 * Deterministic static scan — no renderer, no host. Rules:
 *  1. every `toast.error(<arg>)` argument is either a `formatUiError(...)` call,
 *     a pure Chinese string literal, or an identifier provably assigned from
 *     `formatUiError` in the same file;
 *  2. every `errorMessage:` display-state assignment uses the funnel likewise;
 *  3. the archive-warning render funnels `warning.message`;
 *  4. the settings screen funnels its `error=` prop.
 * Functional paths (workspace/project directories the user must see) and count
 * notices (describeActiveAgents) are NOT error text and stay untouched.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const clientDir = join(process.cwd(), 'client');
const files = readdirSync(clientDir).filter((f) => /\.tsx?$/.test(f)).map((f) => join(clientDir, f));
files.push(join(process.cwd(), 'index.client.tsx'));

/** Balanced-paren argument span starting just after `toast.error(`. */
function callArg(src, openParen) {
  let depth = 0;
  for (let i = openParen; i < src.length; i += 1) {
    const c = src[i];
    if (c === '(') depth += 1;
    else if (c === ')') { depth -= 1; if (depth === 0) return src.slice(openParen + 1, i).trim(); }
  }
  return src.slice(openParen + 1).trim();
}

/** Identifiers assigned from the funnel in this file (const/let/var or reassignment). */
function funnelIdentifiers(src) {
  const ids = new Set();
  const re = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*formatUiError\s*\(|\b([A-Za-z_$][\w$]*)\s*=\s*formatUiError\s*\(/g;
  let m;
  while ((m = re.exec(src)) !== null) ids.add(m[1] ?? m[2]);
  return ids;
}

function isPureChineseLiteral(arg) {
  return /^["'`]/.test(arg) && /[\u4e00-\u9fff]/.test(arg) && !/\$\{/.test(arg);
}

function argIsFunneled(arg, ids) {
  if (/^formatUiError\s*\(/.test(arg)) return true;
  if (isPureChineseLiteral(arg)) return true;
  if (/^[A-Za-z_$][\w$]*$/.test(arg) && ids.has(arg)) return true;
  return false;
}

function lineOf(src, index) {
  return src.slice(0, index).split('\n').length;
}

test('wiring: every toast.error argument goes through formatUiError (or is a pure Chinese literal)', () => {
  const violations = [];
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    const ids = funnelIdentifiers(src);
    const re = /toast\.error\s*\(/g;
    let m;
    while ((m = re.exec(src)) !== null) {
      const arg = callArg(src, m.index + m[0].length - 1);
      if (!argIsFunneled(arg, ids)) {
        violations.push(`${file}:${lineOf(src, m.index)} toast.error(${arg.slice(0, 80)})`);
      }
    }
  }
  assert.deepEqual(violations, [], `toast.error bypasses the display funnel:\n${violations.join('\n')}`);
});

test('wiring: every errorMessage display-state assignment goes through formatUiError', () => {
  const violations = [];
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    const ids = funnelIdentifiers(src);
    const re = /\berrorMessage\s*:\s*/g;
    let m;
    while ((m = re.exec(src)) !== null) {
      const rest = src.slice(m.index + m[0].length);
      const value = /^formatUiError\s*\(/.test(rest) ? 'formatUiError(' : (rest.match(/^[A-Za-z_$][\w$]*/)?.[0] ?? rest.slice(0, 40));
      const ok = /^formatUiError\s*\(/.test(rest) || (ids.has(value) && /^[A-Za-z_$][\w$]*$/.test(value));
      if (!ok) violations.push(`${file}:${lineOf(src, m.index)} errorMessage: ${value}`);
    }
  }
  assert.deepEqual(violations, [], `errorMessage bypasses the display funnel:\n${violations.join('\n')}`);
});

test('wiring: archive-warning render funnels warning.message', () => {
  const src = readFileSync(join(clientDir, 'host-tree-view.tsx'), 'utf8');
  assert.ok(src.includes('formatUiError(warning.message)'), 'archive warning.message must be funneled at render');
  assert.ok(!/\{warning\.message\}/.test(src), 'raw warning.message must not render directly');
});

test('wiring: settings screen funnels its error prop', () => {
  const src = readFileSync(join(clientDir, 'settings-screen.tsx'), 'utf8');
  assert.ok(/error=\{[^}]*formatUiError/.test(src) || /formatUiError\(/.test(src), 'settings error prop must go through formatUiError');
  assert.ok(!/error=\{settings\.status === "error" \|\| settings\.status === "invalid" \? settings\.error : settings\.saveError\}/.test(src), 'raw host settings error must not render directly');
});
