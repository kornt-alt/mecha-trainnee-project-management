// backend/test/attachments.test.js — ตรวจชนิดไฟล์และการตอบไฟล์แนบโดยแทน DB/auth ด้วยของปลอม
'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');

const stub = (file, exports) => { const id = require.resolve(file); require.cache[id] = { id, filename: id, loaded: true, exports }; };
const uploadPath = fs.mkdtempSync(path.join(os.tmpdir(), 'attachments-test-'));
const db = { findById: async () => null, insert: async () => {} };
stub('../config/env', { UPLOAD_PATH: uploadPath });
stub('../db/attachments', db);
stub('../db/projects', { findVisibleById: async () => true });
stub('../middleware/auth', { requireLogin: (req, _res, next) => { req.user = { userid: 'u1' }; next(); } });

let server;
let base;
before(async () => {
  const app = express();
  app.use('/attachments', require('../routes/attachments'));
  app.use(require('../middleware/errorHandler').errorHandler);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((resolve) => server.close(resolve)); await fs.promises.rm(uploadPath, { recursive: true, force: true }); });
beforeEach(() => { db.insert = async () => {}; });

const upload = (type, bytes) => fetch(`${base}/attachments?name=file`, { method: 'POST', headers: { 'Content-Type': type }, body: bytes });

test('rejects image and PDF content whose signatures do not match MIME', async () => {
  for (const type of ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf']) {
    const response = await upload(type, Buffer.from('not-the-declared-format'));
    assert.equal(response.status, 400);
  }
});

test('returns SVG as an attachment with an octet-stream MIME', async () => {
  const id = 'a'.repeat(32);
  db.findById = async () => ({ id, name: 'vector.svg', mime: 'image/svg+xml', size: 11, stored_name: id, uploaded_by: 'u1' });
  await fs.promises.writeFile(path.join(uploadPath, id), '<svg></svg>');
  const response = await fetch(`${base}/attachments/${id}?inline=1`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/octet-stream');
  assert.match(response.headers.get('content-disposition'), /^attachment;/);
});
