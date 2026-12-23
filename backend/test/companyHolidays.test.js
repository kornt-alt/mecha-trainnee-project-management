// Checks Company Holiday route validation and authorization using the existing middleware contracts.
'use strict';
jest.mock('../db/companyHolidays', () => ({ list: jest.fn(), create: jest.fn(), find: jest.fn(), update: jest.fn(), remove: jest.fn() }));
jest.mock('../middleware/auth', () => ({ requireLogin: (_req, _res, next) => next(), requireAdmin: (_req, _res, next) => next() }));
const express = require('express');
const request = require('supertest');
const holidays = require('../db/companyHolidays');
const router = require('../routes/companyHolidays');
const { errorHandler } = require('../middleware/errorHandler');
const app = express(); app.use(express.json()); app.use('/company-holidays', (req, _res, next) => { req.user = { userid: 'admin-1', role: 'ADMIN' }; next(); }, router); app.use(errorHandler);

test('accepts exact calendar date and maps the authenticated creator', async () => {
  holidays.create.mockResolvedValue({ id: 1, title: 'Holiday', date: '2028-02-29', description: null, created_by: 'admin-1' });
  const response = await request(app).post('/company-holidays').send({ title: ' Holiday ', date: '2028-02-29' });
  expect(response.status).toBe(201);
  expect(holidays.create).toHaveBeenCalledWith({ title: 'Holiday', date: '2028-02-29', description: '', createdBy: 'admin-1' });
});
test.each(['2028-02-30', 'not-a-date', '2028-2-01'])('rejects invalid date %s', async (date) => {
  const response = await request(app).post('/company-holidays').send({ title: 'Holiday', date });
  expect(response.status).toBe(400);
  expect(holidays.create).not.toHaveBeenCalled();
});
test('returns conflict for duplicate date/title', async () => {
  holidays.create.mockRejectedValue({ code: 'ER_DUP_ENTRY' });
  const response = await request(app).post('/company-holidays').send({ title: 'Holiday', date: '2028-02-29' });
  expect(response.status).toBe(409);
});
test('returns not found for missing update target', async () => {
  holidays.find.mockResolvedValue(undefined);
  const response = await request(app).patch('/company-holidays/9').send({ title: 'Holiday', date: '2028-02-29' });
  expect(response.status).toBe(404);
  expect(holidays.update).not.toHaveBeenCalled();
});

test('preserves persisted custom colors in POST, PATCH, and GET API responses', async () => {
  const record = { id: 3, title: 'Orange day', date: '2028-02-29', description: '', color: '#FFA500', created_by: 'admin-1' };
  holidays.create.mockResolvedValue(record);
  let response = await request(app).post('/company-holidays').send({ title: record.title, date: record.date, color: '#FFA500' });
  expect(response.status).toBe(201);
  expect(response.body.color).toBe('#FFA500');
  holidays.find.mockResolvedValue({ id: 3 });
  holidays.update.mockResolvedValue({ ...record, color: '#00AA55' });
  response = await request(app).patch('/company-holidays/3').send({ title: record.title, date: record.date, color: '#00AA55' });
  expect(response.status).toBe(200);
  expect(response.body.color).toBe('#00AA55');
  holidays.list.mockResolvedValue([{ ...record, color: null }]);
  response = await request(app).get('/company-holidays');
  expect(response.status).toBe(200);
  expect(response.body[0].color).toBeNull();
});
