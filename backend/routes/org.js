// backend/routes/org.js — โครงองค์กรทั้งก้อนสำหรับฟอร์มผู้ใช้ / โปรเจกต์ และกฎการเห็นฝั่งหน้าเว็บ
//
// mount ที่ `${API}/org` · GET /org → { divisions, sections, teams } (sections = departments + divisionId, teams + sectionId)
'use strict';

const express = require('express');
const org = require('../db/org');
const reference = require('../db/reference');
const { departmentView, teamView } = require('../services/views');
const { wrap } = require('../middleware/errorHandler');

const router = express.Router();

router.get('/', wrap(async (req, res) => {
  const [divisions, sections, teams] = await Promise.all([org.listDivisions(), reference.listDepartments(), reference.listTeams()]);
  res.json({ divisions, sections: sections.map(departmentView), teams: teams.map(teamView) });
}));

module.exports = router;
