// backend/test/companyHolidays.test.js — เส้นวันหยุดบริษัท (validate / สิทธิ์ / รหัสสถานะ) โดยแทน DB + auth ด้วยของปลอม ไม่ต้องมี DB
'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const stub = (path, exports) => { const id = require.resolve(path); require.cache[id] = { id, filename: id, loaded: true, exports }; };
const db = {};
let role = 'ADMIN';
const { AppError, errorHandler } = require('../middleware/errorHandler');
stub('../db/companyHolidays', { list: (...a) => db.list(...a), find: (...a) => db.find(...a), create: (...a) => db.create(...a), update: (...a) => db.update(...a), remove: (...a) => db.remove(...a) });
stub('../middleware/auth', {
  requireLogin: (req, _res, next) => { req.user = { userid: 'admin-1', role }; next(); },
  requireAdmin: (req, _res, next) => { req.user = { userid: 'admin-1', role }; next(role === 'ADMIN' ? undefined : new AppError('เฉพาะผู้ดูแลระบบ', 403)); },
});

let server;
let base;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/h', require('../routes/companyHolidays'));
  app.use('/c', require('../routes/companyCalendar'));
  app.use(errorHandler);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => {
  role = 'ADMIN';
  db.calls = [];
  db.find = async () => ({ id: 3 });
  db.create = async (data) => { db.calls.push(data); return { id: 1, ...data, created_by: data.createdBy }; };
  db.update = async (id, data) => { db.calls.push(data); return { id, ...data }; };
  db.remove = async (id) => { db.calls.push(id); };
});
const realFetch = globalThis.fetch;
const send = (method, path, body) => realFetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });

test('เพิ่มวันหยุด: ตัดช่องว่าง + ผู้สร้างมาจาก token + เก็บสีตัวพิมพ์ใหญ่', async () => {
  const res = await send('POST', '/h', { title: ' Holiday ', date: '2028-02-29', color: '#ffa500', createdBy: 'someone' });
  assert.equal(res.status, 201);
  assert.equal((await res.json()).color, '#FFA500');
  assert.deepEqual(db.calls, [{ title: 'Holiday', date: '2028-02-29', description: '', color: '#FFA500', createdBy: 'admin-1' }]);
});
test('ข้อมูลผิด = 400 ไม่เขียน DB', async () => {
  for (const patch of [{ date: '2028-02-30' }, { date: 'not-a-date' }, { date: '2028-2-01' }, { title: ' ' }, { color: 'red' }]) {
    const res = await send('POST', '/h', { title: 'Holiday', date: '2028-02-29', ...patch });
    assert.equal(res.status, 400, JSON.stringify(patch));
  }
  assert.deepEqual(db.calls, []);
});
test('ชื่อซ้ำวันเดียวกัน = 409', async () => {
  db.create = async () => { throw Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' }); };
  assert.equal((await send('POST', '/h', { title: 'Holiday', date: '2028-02-29' })).status, 409);
});
test('แก้ / ลบอันที่ไม่มี = 404', async () => {
  db.find = async () => null;
  assert.equal((await send('PATCH', '/h/9', { title: 'Holiday', date: '2028-02-29' })).status, 404);
  assert.equal((await send('DELETE', '/h/abc')).status, 404);
  assert.deepEqual(db.calls, []);
});
test('ไม่ใช่ ADMIN เขียนไม่ได้ แต่อ่านได้', async () => {
  role = 'USER';
  db.list = async () => [{ id: 1, title: 'A', date: '2028-02-29', color: null }];
  assert.equal((await send('POST', '/h', { title: 'Holiday', date: '2028-02-29' })).status, 403);
  assert.equal((await send('DELETE', '/h/3')).status, 403);
  const res = await send('GET', '/h');
  assert.equal(res.status, 200);
  assert.equal((await res.json())[0].color, null);
});
test('proxy ปฏิทิน: ส่งช่วงวันต่อ · ช่วงผิด = 400 · ต้นทางล่ม = 502', async (t) => {
  let asked;
  t.after(() => { globalThis.fetch = realFetch; });
  globalThis.fetch = async (url) => { asked = url; return new Response('[{"title":"x"}]'); };
  const ok = await send('GET', '/c?start=2028-02-01T00:00:00%2B07:00&end=2028-02-29');
  assert.deepEqual(await ok.json(), [{ title: 'x' }]);
  assert.equal(asked.searchParams.get('start'), '2028-02-01T00:00:00+07:00');
  assert.equal((await send('GET', '/c?start=oops')).status, 400);
  globalThis.fetch = async () => { throw new Error('offline'); };
  assert.equal((await send('GET', '/c')).status, 502);
  globalThis.fetch = async () => new Response('<html>');
  assert.equal((await send('GET', '/c')).status, 502);
});
