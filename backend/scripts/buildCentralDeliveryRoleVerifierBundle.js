// Builds and verifies a non-root staged verifier bundle; never installs or executes it.
'use strict';
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '../..');
const DEFAULT_OUT = '/home/kie/.codex/central-delivery-role-verifier-bundle';
const FILES = ['runCentralDeliveryRoleVerifier.js', 'centralDeliveryRoleVerifier.js'];
function digest(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function regular(file) { const stat = fs.lstatSync(file); if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('BUNDLE_SOURCE_INVALID'); }
function build(out = DEFAULT_OUT) {
  fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(path.join(out, 'scripts'), { recursive: true });
  for (const name of FILES) { const source = path.join(ROOT, 'backend/scripts', name); regular(source); fs.copyFileSync(source, path.join(out, 'scripts', name)); }
  const manifest = { format: 1, runtime: '/usr/bin/node', files: FILES.map((name) => ({ path: `scripts/${name}`, type: 'file', sha256: digest(path.join(out, 'scripts', name)), mode: '0444', owner: 'root:root' })), policy: { rootOwned: true, directoryMode: '0555', noSymlinks: true } };
  fs.writeFileSync(path.join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o444, flag: 'wx' });
  fs.writeFileSync(path.join(out, 'launcher.sh'), '#!/bin/sh\nset -eu\n[ "$#" -eq 0 ] || exit 64\n[ "${NODE_OPTIONS-}" = "" ] || exit 64\nunset NODE_PATH NODE_OPTIONS NODE_PRESERVE_SYMLINKS\ncd -- /home/kie/.codex/central-delivery-role-verifier-bundle\nexec /usr/bin/node /home/kie/.codex/central-delivery-role-verifier-bundle/scripts/runCentralDeliveryRoleVerifier.js\n', { mode: 0o555, flag: 'wx' });
  return verify(out);
}
function verify(out = DEFAULT_OUT) { const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'))); const names = new Set(manifest.files.map((entry) => entry.path)); const actual = []; function walk(dir) { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, entry.name); const rel = path.relative(out, full); if (entry.isSymbolicLink() || entry.isDirectory() && entry.name === 'node_modules') throw new Error('BUNDLE_UNEXPECTED_LINK_OR_DEPENDENCY'); if (entry.isDirectory()) walk(full); else actual.push(rel); } } walk(out); for (const file of manifest.files) { const full = path.join(out, file.path); regular(full); if (digest(full) !== file.sha256) throw new Error('BUNDLE_HASH_MISMATCH'); } if (actual.filter((file) => file !== 'manifest.json' && file !== 'launcher.sh').some((file) => !names.has(file))) throw new Error('BUNDLE_UNEXPECTED_FILE'); return { files: manifest.files.length, verified: true, runtime: manifest.runtime, runtimeAvailable: fs.existsSync(manifest.runtime) }; }
if (require.main === module) { try { process.stdout.write(`${JSON.stringify(build(process.argv[2] || DEFAULT_OUT))}\n`); } catch (error) { process.stderr.write(`${error.message === 'BUNDLE_HASH_MISMATCH' ? error.message : 'BUNDLE_BUILD_FAILED'}\n`); process.exitCode = 1; } }
module.exports = { build, verify, DEFAULT_OUT };
