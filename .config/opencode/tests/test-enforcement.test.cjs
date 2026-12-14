const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

// Test the installed parser without starting the OpenCode plugin or disabling its hook.
const source = readFileSync(path.join(__dirname, '../plugins/test-enforcement.js'), 'utf8');
const parserSource = source.slice(source.indexOf('function parseGenericOutput('), source.indexOf('function detectFramework('));
const parse = vm.runInNewContext(`${parserSource}\nparseGenericOutput;`);
const summary = ' Test Files 12 passed (12)\n      Tests 30 passed (30)\n';

test('cached NX output does not turn a logged chunk error into failed tests', () => {
  const result = parse({ ok: true, stdout: `Loading chunk 123 failed\n${summary}` });
  assert.equal(result.failed, 0);
  assert.equal(result.passed, 30);
  assert.equal(result.total, 30);
  assert.equal(result.allPassed, true);
});

test('uncached output counts tests rather than files and ignores fixture errors on stderr', () => {
  const result = parse({ ok: true, stdout: summary, stderr: 'Error: Loading chunk 123 failed' });
  assert.equal(result.passed, 30);
  assert.equal(result.failed, 0);
  assert.equal(result.allPassed, true);
});

test('ANSI color codes do not hide the test summary', () => {
  const result = parse({ ok: true, stdout: '\u001b[2m Tests \u001b[22m\u001b[32m30 passed\u001b[39m (30)' });
  assert.equal(result.passed, 30);
  assert.equal(result.allPassed, true);
});

test('real failed tests still block the gate', () => {
  const result = parse({ ok: false, stdout: 'Loading chunk 123 failed\nTests 2 failed | 28 passed (30)' });
  assert.equal(result.failed, 2);
  assert.equal(result.passed, 28);
  assert.equal(result.allPassed, false);
});

test('zero failed in a summary is zero, not one', () => {
  const result = parse({ ok: true, stdout: 'Tests: 30 passed, 0 failed' });
  assert.equal(result.failed, 0);
  assert.equal(result.allPassed, true);
});

test('a nonzero command exit blocks even when the test summary is green', () => {
  assert.equal(parse({ ok: false, stdout: summary }).allPassed, false);
});

test('a build failure without test counts blocks and retains stderr diagnostics', () => {
  const result = parse({ ok: false, stdout: 'Building project', stderr: 'Error: compilation failed' });
  assert.equal(result.allPassed, false);
  assert.equal(result.failed, 1);
  assert.match(result.output, /compilation failed/);
});

test('a stderr-only test summary is parsed', () => {
  const result = parse({ ok: true, stdout: '', stderr: summary });
  assert.equal(result.passed, 30);
  assert.equal(result.allPassed, true);
});

test('a failed summary on stderr is not hidden by stdout progress', () => {
  const result = parse({ ok: false, stdout: 'Starting tests', stderr: 'Tests: 1 failed, 29 passed' });
  assert.equal(result.failed, 1);
  assert.equal(result.passed, 29);
  assert.equal(result.allPassed, false);
});

test('an empty successful command does not prove that tests passed', () => {
  assert.equal(parse({ ok: true, stdout: '', stderr: '' }).allPassed, false);
});

test('Node TAP totals are read without counting task output', () => {
  const result = parse({ ok: true, stdout: 'TAP version 13\n# 99 failed\n1..3\n# tests 3\n# suites 0\n# pass 2\n# fail 0\n# cancelled 0\n# skipped 1\n# todo 0\n' });
  assert.equal(result.passed, 2);
  assert.equal(result.failed, 0);
  assert.equal(result.allPassed, true);
});

test('Node spec totals report failures', () => {
  const result = parse({ ok: false, stdout: 'ℹ tests 3\nℹ suites 0\nℹ pass 2\nℹ fail 1\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0\n' });
  assert.equal(result.passed, 2);
  assert.equal(result.failed, 1);
  assert.equal(result.allPassed, false);
});

test('pytest summary remains supported', () => {
  const result = parse({ ok: true, stdout: '================= 4 passed in 0.1s =================' });
  assert.equal(result.passed, 4);
  assert.equal(result.allPassed, true);
});

test('RSpec failures still block', () => {
  const result = parse({ ok: false, stdout: '4 examples, 1 failure' });
  assert.equal(result.failed, 1);
  assert.equal(result.allPassed, false);
});
