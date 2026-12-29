// backend/routes/reference.js — ข้อมูลอ้างอิงที่ทุกหน้าใช้: พนักงาน แผนก ทีม ป้ายงาน
//
// mount ที่ `${API}` (ได้ /employees, /departments, /teams) · /labels ย้ายไป routes/labels.js · guest อ่านได้ —
// หน้าโปรเจกต์ public ต้องแสดงชื่อคนกับป้ายงาน · guest ไม่ได้ email
'use strict';

const express = require('express');
const users = require('../db/users');
const reference = require('../db/reference');
const org = require('../db/org');
const { employeeView, departmentView, teamView } = require('../services/views');
const { optionalLogin } = require('../middleware/auth');
const { wrap } = require('../middleware/errorHandler');

const router = express.Router();

// login แล้ว = ทุกคนรวมบัญชีที่ปิด (มี isActive — งานเดิมยังต้องแสดงชื่อ, ตัวเลือกคนกรอง isActive เอง) + สังกัด / role
// guest = เฉพาะบัญชีที่เปิด ไม่มี email / สังกัด · คำขอสมัครที่รออนุมัติไม่ส่งทั้งสองแบบ (ADMIN เห็นใน GET /users)
router.get('/employees', optionalLogin, wrap(async (req, res) => {
  if (!req.user) {
    res.json((await users.list({ activeOnly: true, excludePending: true })).map((u) => employeeView(u, { includeEmail: false })));
    return;
  }
  const orgByUser = await org.orgForUsers();
  res.json((await users.list({ excludePending: true })).map((u) => employeeView(u, { org: orgByUser.get(u.userid) || org.EMPTY_ORG })));
}));

router.get('/departments', wrap(async (req, res) => {
  res.json((await reference.listDepartments()).map(departmentView));
}));

router.get('/teams', wrap(async (req, res) => {
  res.json((await reference.listTeams()).map(teamView));
}));

module.exports = router;
