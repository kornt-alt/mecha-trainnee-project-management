// Runs the standard production build and removes the copied development-only lab.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function resolveBuildOutput(output) {
  const absolute = path.resolve(output);
  let ancestor = absolute;
  while (!fs.existsSync(ancestor) && !fs.lstatSync(ancestor, { throwIfNoEntry: false })) {
    ancestor = path.dirname(ancestor);
  }
  if (fs.realpathSync(ancestor) !== ancestor) {
    throw new Error('Build output is redirected by a symlink.');
  }
  return absolute;
}

function excludeLoginLab(output) {
  const directory = resolveBuildOutput(output);
  if (!fs.statSync(directory).isDirectory()) {
    throw new Error('Build output must be a directory.');
  }
  const lab = path.join(directory, 'login-animation-lab');
  const entry = fs.lstatSync(lab, { throwIfNoEntry: false });
  if (!entry) return;
  if (entry.isSymbolicLink()) {
    throw new Error('Refusing to remove a symlink at the build cleanup target.');
  }
  if (!entry.isDirectory()) {
    throw new Error('The build cleanup target is not a directory.');
  }
  fs.rmSync(lab, { recursive: true });
}

function build() {
  const frontend = fs.realpathSync(path.resolve(__dirname, '..'));
  process.chdir(frontend);
  process.env.BABEL_ENV = 'production';
  process.env.NODE_ENV = 'production';
  require('react-scripts/config/env');

  const output = resolveBuildOutput(process.env.BUILD_PATH || 'build');
  const contains = (parent, child) => parent === child || child.startsWith(parent + path.sep);
  if (output === path.parse(output).root || contains(output, frontend)
    || ['public', 'src', 'scripts', 'node_modules'].some((name) => contains(path.join(frontend, name), output))) {
    throw new Error('Refusing to use a source or dependency directory as build output.');
  }

  const result = spawnSync(process.execPath, [
    require.resolve('react-scripts/bin/react-scripts.js'), 'build', ...process.argv.slice(2),
  ], { stdio: 'inherit', env: { ...process.env, BUILD_PATH: output } });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
    return;
  }
  excludeLoginLab(output);
}

if (require.main === module) build();

module.exports = { excludeLoginLab, resolveBuildOutput };
