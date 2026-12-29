// backend/test/cors.test.js — ตรวจ CORS allowlist โดยโหลด bootstrap ด้วย env ทดสอบ
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

test('CORS allows configured local origin and rejects an unlisted origin', async () => {
  const child = spawn(process.execPath, ['-e', `
    require('./test/helpers/testEnv');
    process.env.CORS_ORIGINS = 'http://localhost:3000,https://app.example.test';
    const app = require('./index');
    const server = app.listen(0, '127.0.0.1', () => console.log(server.address().port));
  `], { cwd: path.resolve(__dirname, '..'), env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const output = await new Promise((resolve, reject) => {
    let text = '';
    child.stdout.on('data', (chunk) => { text += chunk; const port = text.match(/\n?(\d+)\n/); if (port) resolve({ child, port: port[1] }); });
    child.on('error', reject);
  });
  try {
    const allowed = await fetch(`http://127.0.0.1:${output.port}/PROJECT-MANAGEMENT/api/health`, { headers: { Origin: 'http://localhost:3000' } });
    const denied = await fetch(`http://127.0.0.1:${output.port}/PROJECT-MANAGEMENT/api/health`, { headers: { Origin: 'https://not-allowed.example' } });
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://localhost:3000');
    assert.equal(denied.headers.get('access-control-allow-origin'), null);
  } finally {
    output.child.kill();
  }
});
