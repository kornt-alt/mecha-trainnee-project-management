// Proxies Minebea's company calendar so browsers do not depend on third-party CORS.
'use strict';
const express = require('express');
const https = require('https');
const { requireLogin } = require('../middleware/auth');
const { wrap, AppError } = require('../middleware/errorHandler');
const router = express.Router();
const SOURCE = 'https://dmail2.minebea.co.th/Employee_Service/Calendar/json/Cal_Normal.json';
const fetchCalendar = (query) => new Promise((resolve, reject) => {
  const url = new URL(SOURCE); url.searchParams.set('v', '10');
  if (query.start) url.searchParams.set('start', query.start);
  if (query.end) url.searchParams.set('end', query.end);
  https.get(url, (res) => { let body = ''; res.setEncoding('utf8'); res.on('data', (chunk) => { body += chunk; }); res.on('end', () => { if (res.statusCode < 200 || res.statusCode >= 300) return reject(new Error(`Minebea calendar HTTP ${res.statusCode}`)); try { resolve(JSON.parse(body)); } catch { reject(new Error('Minebea calendar returned invalid JSON')); } }); }).on('error', reject);
});
router.get('/', requireLogin, wrap(async (req, res) => { try { const data = await fetchCalendar(req.query); if (!Array.isArray(data)) throw new Error('Minebea calendar response is not an array'); res.json(data); } catch (error) { throw new AppError('ไม่สามารถโหลดปฏิทินบริษัทได้', 502, error); } }));
module.exports = router;
