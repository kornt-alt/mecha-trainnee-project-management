// backend/scripts/resetForTrial.js — ล้างข้อมูลทุกตารางให้ว่าง เตรียมเริ่มทดลองใช้จริง เหลือไว้เฉพาะบัญชี ADMIN ที่ระบุ
//
// ใช้:  npm run db:reset -- --keep <userid> [--keep <userid> ...] [--yes] [--backup-dir <path>]
//   --keep        บัญชีที่เก็บไว้ (ต้องมีอยู่จริง อย่างน้อย 1) → ตั้งเป็น ADMIN ที่เปิดใช้งาน ล้างสถานะรออนุมัติ
//                 รหัสผ่าน / บัตรเดิมคงไว้ · สังกัด Section หายไปพร้อมโครงองค์กร (ตั้งใหม่ที่หน้า /admin/org)
//   --yes         ไม่ถามให้พิมพ์ชื่อ DB ยืนยัน
//   --backup-dir  ที่เก็บไฟล์สำรอง (ค่าเริ่ม: โฟลเดอร์ PROJECT_MANAGEMENT_db_backup ข้าง repo — อยู่นอก git)
//
// ลบทุกอย่าง: โปรเจกต์ งาน สิ่งส่งมอบ ป้าย แจ้งเตือน activity log ผู้ใช้อื่น และโครงองค์กร Division / Section / ทีม
// ⚠️ ย้อนไม่ได้ — สำรองทุกตารางเป็น JSON ก่อนลบเสมอ (เครื่อง server ไม่มี mysql CLI ให้ mysqldump)
// ⚠️ DB user ไม่มีสิทธิ์ DROP / TRUNCATE → ใช้ DELETE + ALTER … AUTO_INCREMENT (แบบ scripts/seedMock.js)
// ⚠️ ลิสต์ตาราง = ลิสต์เดียวกับ scripts/seedMock.js TABLES — เพิ่มตารางใน schema.sql ต้องเพิ่มทั้งสองที่
'use strict';

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const mysql = require('mysql2/promise');
const env = require('../config/env');

// ลำดับลบ: ลูกก่อนแม่ (ปิด FK check ระหว่างลบอยู่แล้ว แต่เรียงไว้ให้อ่านง่าย) · users ลบแยกเพราะเก็บบางคน
const TABLES = ['central_telegram_reconciliations', 'central_telegram_delivery_attempts', 'central_telegram_deliveries', 'central_telegram_unrouted_events',
  'central_telegram_event_routes', 'central_telegram_event_route_settings', 'central_telegram_destinations', 'central_telegram_bot_config',
  'telegram_updates', 'telegram_deliveries', 'telegram_preferences', 'telegram_link_tokens',
  'telegram_links', 'telegram_bots',
  'company_holidays', 'boards', 'attachments', 'api_tokens', 'git_commit_links', 'project_repos', 'task_comments', 'project_costs', 'project_sections',
  'management_scopes', 'user_sections', 'notifications', 'activities', 'deliverables', 'task_labels', 'labels', 'task_checklist_items',
  'task_collaborators', 'tasks', 'project_members', 'projects', 'team_members', 'teams', 'logs', 'departments', 'divisions'];
const AUTO_INCREMENT_TABLES = ['notifications', 'activities', 'deliverables', 'labels', 'task_checklist_items', 'tasks', 'projects', 'logs',
  'management_scopes', 'task_comments', 'project_repos', 'api_tokens', 'company_holidays',
  'central_telegram_reconciliations', 'central_telegram_delivery_attempts', 'central_telegram_deliveries', 'central_telegram_destinations',
  'telegram_deliveries', 'telegram_link_tokens', 'telegram_links', 'telegram_bots'];
const ALL_TABLES = [...TABLES, 'users'];

const argValues = (name) => process.argv.flatMap((arg, i) => (arg === name && process.argv[i + 1] ? [process.argv[i + 1]] : []));
const ask = (question) => new Promise((resolve) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question(question, (answer) => { rl.close(); resolve(answer.trim()); });
});
const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};
const counts = async (conn) => {
  const result = {};
  for (const table of ALL_TABLES) {
    const [rows] = await conn.query(`SELECT COUNT(*) AS n FROM ${table}`);
    result[table] = Number(rows[0].n);
  }
  return result;
};

const main = async () => {
  const keep = [...new Set(argValues('--keep').map((id) => id.trim().toLowerCase()).filter(Boolean))];
  if (!keep.length) throw new Error('ระบุบัญชีที่จะเก็บไว้: npm run db:reset -- --keep <userid> (กันล้างแล้วไม่เหลือ ADMIN)');
  const backupDir = argValues('--backup-dir')[0]
    || path.resolve(__dirname, '..', '..', '..', 'PROJECT_MANAGEMENT_db_backup');

  const conn = await mysql.createConnection({
    host: env.DB_HOST, port: env.DB_PORT, user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME,
    dateStrings: true, // สำรองวันที่ตามที่เก็บ ไม่แปลง timezone
  });
  try {
    const [found] = await conn.query('SELECT userid, name, role, is_active FROM users WHERE LOWER(userid) IN (?)', [keep]);
    const missing = keep.filter((id) => !found.some((u) => u.userid.toLowerCase() === id));
    if (missing.length) throw new Error(`ไม่พบบัญชี ${missing.join(', ')} — สร้างก่อนด้วย npm run user:add (ไม่ล้างอะไร)`);

    const before = await counts(conn);
    console.log(`[reset] DB: ${env.DB_USER}@${env.DB_HOST}:${env.DB_PORT}/${env.DB_NAME}`);
    console.log(`[reset] เก็บไว้: ${found.map((u) => `${u.userid} (${u.name})`).join(', ')} → ADMIN เปิดใช้งาน`);
    console.log('[reset] จะลบ (แถว):', Object.entries(before).filter(([, n]) => n).map(([t, n]) => `${t} ${n}`).join(' · ') || '-');

    if (!process.argv.includes('--yes')) {
      const answer = await ask(`พิมพ์ชื่อ DB "${env.DB_NAME}" เพื่อยืนยันการล้าง (ย้อนไม่ได้): `);
      if (answer !== env.DB_NAME) { console.log('[reset] ยกเลิก — ไม่ได้ลบอะไร'); return; }
    }

    // 1) สำรองทุกตารางก่อน
    fs.mkdirSync(backupDir, { recursive: true });
    const backup = { createdAt: new Date().toISOString(), database: env.DB_NAME, host: env.DB_HOST, tables: {} };
    for (const table of ALL_TABLES) {
      const [rows] = await conn.query(`SELECT * FROM ${table}`);
      backup.tables[table] = rows;
    }
    const backupFile = path.join(backupDir, `reset-${env.DB_NAME}-${stamp()}.json`);
    fs.writeFileSync(backupFile, JSON.stringify(backup, null, 1));
    console.log(`[reset] สำรองแล้ว: ${backupFile}`);

    // 2) ล้าง — transaction เดียว (DELETE ย้อนได้ใน InnoDB ถ้าพังกลางทาง) · ALTER AUTO_INCREMENT ทำหลัง commit (ALTER commit เอง)
    const keptIds = found.map((u) => u.userid);
    await conn.beginTransaction();
    try {
      await conn.query('SET FOREIGN_KEY_CHECKS = 0');
      for (const table of TABLES) await conn.query(`DELETE FROM ${table}`);
      await conn.query('DELETE FROM users WHERE userid NOT IN (?)', [keptIds]);
      await conn.query(
        "UPDATE users SET role = 'ADMIN', is_active = 1, pending_approval = 0, department_id = NULL, updated_at = NOW() WHERE userid IN (?)",
        [keptIds]
      );
      await conn.query('SET FOREIGN_KEY_CHECKS = 1');
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      await conn.query('SET FOREIGN_KEY_CHECKS = 1');
      throw err;
    }
    for (const table of AUTO_INCREMENT_TABLES) await conn.query(`ALTER TABLE ${table} AUTO_INCREMENT = 1`);
    await conn.query(
      "INSERT INTO logs (action, target_id, target_type, comment, created_at) VALUES ('DB_RESET', ?, 'SYSTEM', ?, NOW())",
      [env.DB_NAME, `kept ${keptIds.join(', ')} · backup ${path.basename(backupFile)}`]
    );

    // 3) ตรวจผล
    const after = await counts(conn);
    const leftovers = Object.entries(after).filter(([t, n]) => n && !(t === 'users' && n === keptIds.length) && !(t === 'logs' && n === 1));
    console.log('[reset] เหลือ (แถว):', Object.entries(after).filter(([, n]) => n).map(([t, n]) => `${t} ${n}`).join(' · '));
    if (leftovers.length) throw new Error(`ยังมีข้อมูลค้าง: ${leftovers.map(([t, n]) => `${t} ${n}`).join(', ')}`);
    console.log('[reset] สำเร็จ — ตั้งโครงองค์กรต่อที่หน้า /admin/org (login ด้วยบัญชีที่เก็บไว้)');
  } finally {
    await conn.end();
  }
};

main().catch((err) => {
  console.error(`[reset] ล้มเหลว: ${err.message}`);
  process.exit(1);
});
