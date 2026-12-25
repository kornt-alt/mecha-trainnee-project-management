// Checks that production cleanup only removes the copied lab directory.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { excludeLoginLab, resolveBuildOutput } = require('./build-production.cjs');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mecha-build-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test('removes the full lab copy while preserving other output and source assets', (t) => {
  const root = fixture(t);
  const source = path.join(root, 'public/login-animation-lab');
  const output = path.join(root, 'custom');
  const copy = path.join(output, 'login-animation-lab');
  fs.mkdirSync(source, { recursive: true });
  fs.mkdirSync(path.join(copy, 'revision'), { recursive: true });
  fs.writeFileSync(path.join(source, 'index.html'), 'source');
  fs.writeFileSync(path.join(copy, 'revision/index.html'), 'copy');
  fs.writeFileSync(path.join(output, 'index.html'), 'app');

  excludeLoginLab(output);
  excludeLoginLab(output);
  assert.deepEqual(fs.readdirSync(output), ['index.html']);
  assert.equal(fs.readFileSync(path.join(source, 'index.html'), 'utf8'), 'source');
});

test('refuses a redirected output and a symlink at the cleanup target', (t) => {
  const root = fixture(t);
  const outside = path.join(root, 'outside');
  const output = path.join(root, 'output');
  fs.mkdirSync(outside);
  fs.mkdirSync(output);
  fs.symlinkSync(outside, path.join(root, 'alias'), 'dir');
  fs.symlinkSync(outside, path.join(output, 'login-animation-lab'), 'dir');

  assert.throws(() => resolveBuildOutput(path.join(root, 'alias', 'nested')), /redirected/);
  assert.throws(() => excludeLoginLab(output), /symlink/);
  assert.ok(fs.existsSync(outside));
  assert.equal(resolveBuildOutput(path.join(output, 'new')), path.join(output, 'new'));
});
