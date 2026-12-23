// backend/index.js — bootstrap เท่านั้น: mount routes, จับ error, เช็ค DB แล้ว listen
//
// ⚠️ Apache เสิร์ฟ frontend/build เอง Express ทำแค่ API
//    ห้ามใส่ express.static หรือ React fallback route เข้ามา
//
// เพิ่มหมวดใหม่: สร้าง routes/<หมวด>.js แล้ว mount ที่ `${API}/<หมวด>` ข้างล่าง (ก่อน notFoundApi)
'use strict';

const express = require('express');
const cors = require('cors');

const env = require('./config/env');
const { loadRuntimePool } = require('./config/runtimeDatabase');
const runtimePool = loadRuntimePool(env, 'api');
const { ping } = runtimePool;
const { errorHandler, notFoundApi } = require('./middleware/errorHandler');
const { notImplemented } = require('./middleware/notImplemented');
const { startApiAfterIdentity } = require('./services/runtimeApiStartup');

const app = express();
const API = `${env.APP_BASE}/api`;

app.use(express.json());
app.use(cors());

// ── routes ────────────────────────────────────────────────────────────────

app.get(`${API}/health`, health);

app.use(`${API}/auth`, require('./routes/auth'));
app.use(`${API}/users`, require('./routes/users'));
app.use(`${API}/projects`, require('./routes/projects'));
app.use(`${API}/tasks`, require('./routes/tasks'));
app.use(`${API}/notifications`, require('./routes/notifications'));
app.use(`${API}/company-holidays`, require('./routes/companyHolidays'));
app.use(`${API}/company-calendar`, require('./routes/companyCalendar'));
app.use(`${API}/telegram`, require('./routes/telegram'));
app.use(`${API}/telegram`, require('./routes/telegramCentralRouting').createCentralTelegramRoutingRouter());
app.use(`${API}/telegram/central-bot`, require('./routes/telegramCentralBot').createTelegramCentralBotRouter());
app.use(API, require('./routes/reference')); // /employees, /departments, /teams, /labels

// เส้นเขียนที่ยังไม่ทำตอบ 501 (รอ Phase B) — ต้องอยู่หลัง router จริง
app.use(API, notImplemented);
// ต้องอยู่หลัง route ทั้งหมด — เส้นที่ไม่มีจริงใต้ /api ตอบ JSON ไม่ใช่ HTML
app.use(API, notFoundApi);
app.use(errorHandler);

// health บอกด้วยว่าต่อ DB ได้ไหม — หน้า Home ใช้เช็คว่า setup ครบหรือยัง (ไม่โชว์ข้อความ error ของ DB)
async function health(req, res) {
  const dbErr = await ping();
  res.json({ ok: true, appBase: env.APP_BASE, db: dbErr ? 'down' : 'up' });
}

// ── start ─────────────────────────────────────────────────────────────────

const validationIpcEnabled = process.argv.slice(2).length === 1 && process.argv[2] === '--runtime-db-identity-ipc';
let ipc;
let shutdownPromise;
let server;
async function startApi() {
  server = await startApiAfterIdentity({
    verifyIdentity: runtimePool.verifyIdentity,
    closePool: runtimePool.close,
    log: (category) => console.error(`[db] ${category}`),
    listen: () => app.listen(env.PORT, async () => {
  console.log(`[server] พร้อมใช้งานที่ port ${env.PORT} · API อยู่ที่ ${API}`);
  const dbStatus = await ping();
  if (dbStatus) console.warn(`[db] ${dbStatus}`);
  else console.log('[db] DB_READY');
  if (validationIpcEnabled) {
    try {
      const { createRuntimeIdentityIpc } = require('./services/runtimeDatabaseIdentityIpc');
      ipc = createRuntimeIdentityIpc({ pool: runtimePool.pool, env });
      await ipc.start();
    } catch (error) {
      const { classifyStartupError } = require('./services/runtimeDatabaseIdentityIpc');
      console.error(`[identity-diagnostic] IPC unavailable: ${classifyStartupError(error)}`);
      await shutdown();
      process.exitCode = 1;
    }
  }
    }),
  });
  if (!server) process.exitCode = 1;
}
void startApi();

async function shutdown() {
  if (shutdownPromise) return shutdownPromise;
  shutdownPromise = (async () => {
    await ipc?.close().catch(() => {});
    if (server) await new Promise((resolve) => server.close(resolve));
    await runtimePool.close?.().catch(() => {});
  })();
  return shutdownPromise;
}

if (validationIpcEnabled) {
  process.once('SIGINT', () => { void shutdown(); });
  process.once('SIGTERM', () => { void shutdown(); });
}
