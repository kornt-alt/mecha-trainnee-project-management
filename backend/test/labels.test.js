// backend/test/labels.test.js — สิทธิ์การจัดการป้ายงาน โดยแทน DB และ auth ด้วยของปลอม
'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('node:http');

const stub = (path, exports) => { const id = require.resolve(path); require.cache[id] = { id, filename: id, loaded: true, exports }; };
const db = {};
let role = 'USER';
stub('../db/reference', { listLabels: async () => [{ id: 1, name: 'A', color: '#000000' }] });
stub('../db/pool', { query: async (...args) => db.query(...args) });
stub('../middleware/auth', { requireLogin: (req, _res, next) => { req.user = { userid: 'u1', role }; next(); } });

let server;
let base;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/labels', require('../routes/labels'));
  app.use(require('../middleware/errorHandler').errorHandler);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => {
  role = 'USER';
  db.calls = [];
  db.query = async (...args) => {
    db.calls.push(args);
    if (String(args[0]).startsWith('SELECT id, name, color')) return [[{ id: 1, name: 'A', color: '#000000' }]];
    if (String(args[0]).startsWith('INSERT INTO labels')) return [{ insertId: 1 }];
    if (String(args[0]).startsWith('UPDATE labels')) return [{ affectedRows: 1 }];
    if (String(args[0]).startsWith('DELETE FROM labels')) return [{ affectedRows: 1 }];
    return [[]];
  };
});

const send = (method, path, body) => fetch(base + path, {
  method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
});

test('USERสร้าง label ได้ แต่แก้ชื่อลบไม่ได้', async () => {
  assert.equal((await send('POST', '/labels', { name: 'A', color: '#000000' })).status, 201);
  assert.equal((await send('PATCH', '/labels/1', { name: 'B' })).status, 403);
  assert.equal((await send('DELETE', '/labels/1')).status, 403);
});

test('ADMIN และ MANAGEMENT แก้ชื่อลบได้', async () => {
  for (const allowedRole of ['ADMIN', 'MANAGEMENT']) {
    role = allowedRole;
    assert.equal((await send('PATCH', '/labels/1', { name: allowedRole })).status, 200);
    assert.equal((await send('DELETE', '/labels/1')).status, 200);
  }
});
