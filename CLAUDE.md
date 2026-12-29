# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# PROJECT_MANAGEMENT ("MECHA — Project Management") — โปรเจกต์น้องฝึกงาน

เว็บจัดการและติดตามสถานะโปรเจกต์ โครงตาม skill `korn-web-stack` (ต้นแบบ `D:\SCRIPT\WEB\MECHA2_QC_GAUGE_SYSTEM`) — Korn ทำโครง, น้องฝึกงานพัฒนาต่อผ่าน branch + Pull Request บน GitHub (`kornt-alt`)

**อ่านก่อนแก้โค้ด:** `AGENTS.md` (กฎ agent: Superpowers workflow บังคับ, protected areas, git safety) · `coding-rules.md` (กฎทีม + Reuse First) · `README.md` (คู่มือน้อง) · notes ของ feature เช่น `frontend/WORKLOAD_IMPLEMENTATION_NOTES.md`, `frontend/workspace-changes.md`

## ⚠️ Phase ปัจจุบัน: backend Phase B เสร็จ (เส้นเขียนครบ) · frontend ต่อ API ได้แล้ว — mock ยังเป็นค่าเริ่มต้น

- **สัญญากลาง frontend ↔ backend: `docs/api-contract.md`** — shape JSON = shape mock data, ตารางสิทธิ์, รหัสสถานะ (404 มองไม่เห็น / 403 ไม่มีสิทธิ์ / 409 สถานะขัด) · แก้ API ต้องแก้เอกสารนี้ด้วย
- backend: Phase A (2026-11-20) อ่าน + login · Phase B (2026-11-30) เส้นเขียนทุกหมวด + โครงองค์กร Division → Section → Team + role `MANAGEMENT` + token อ่านอย่างเดียว `pmt_…` + webhook git
- Korn อนุญาตให้ agent แตะ `backend/` เมื่อสั่งงาน backend (ยกเว้นจากข้อห้ามใน `AGENTS.md`) · ห้ามแตะ `frontend/src` ตอนทำงาน backend เว้นแต่สั่งชัดในเทิร์นนั้น

- **สองโหมดข้อมูล (`frontend/src/utils/dataSource.js`)** เลือกตอน build: `REACT_APP_DATA_SOURCE=api` (+ `REACT_APP_API_ORIGIN` ถ้า backend คนละ origin) · ไม่ตั้ง = **mock** (ค่าเริ่มต้น — Playwright ทั้งชุดอิงโหมดนี้) · `npm run build` อ่าน `frontend/.env.production` (`REACT_APP_DATA_SOURCE=api`) เอง — build ขึ้น server ไม่ต้องตั้งตัวแปร · **ห้ามใส่ค่านี้ใน `.env` / `.env.development`** (npm start ที่ Playwright ใช้ต้องเป็น mock · ตั้ง api ตอน dev ใช้ `.env.development.local` ที่ไม่ขึ้น git) · build แบบ mock = `$env:REACT_APP_DATA_SOURCE='mock'` ทับ
  - mock: `MockDataContext` เก็บ state ใน memory จาก `frontend/src/data/*.js` — รีเฟรชแล้วรีเซ็ต
  - api: หลัง login โหลดทุกอย่างผ่าน `context/apiSync.js loadSnapshot` (เส้นรวม `/tasks`, `/deliverables`, `/activities`, `/costs`, `/tasks/comments` …) · การแก้ = กฎ mock ตัดสินทันที แล้วต่อคิวส่ง server ทีละอัน (`createSyncQueue`) · server ไม่ยอม → ข้อความไทยใน `common/DataSyncBanner.js` + โหลดใหม่ (ย้อนกลับ) · **การสร้าง (งาน / สิ่งส่งมอบ / ป้าย / ผู้ใช้) คืน Promise** — ผู้เรียกต้อง `await` · โหลดใหม่ทุก 60 วินาที / กลับมาที่แท็บ / หลังคิวว่าง · server กรองสิทธิ์แล้ว context ไม่กรองซ้ำ
  - หน้าใหม่: เรียกผ่าน `useMockData()` เหมือนเดิม — ได้ทั้งสองโหมดโดยไม่ต้องรู้ · เพิ่ม mutation ใหม่ต้องเพิ่มทางส่ง server ใน `mirrored` / `creators` ของ context และเส้นใน backend
- `Home.js`, `About.js` เรียก `useLoad('/health')` (ตอบ `{ ok, db }` — ไม่มี field `status`) · ป้าย "ข้อมูลตัวอย่าง" ตัดสินจาก `useMockData().dataSource` เท่านั้น อย่าเดาโหมดจากผล API · `Projects.js` บันทึก / ลบโปรเจกต์ผ่าน `api.*` ตรงในโหมด api แล้ว `refreshFromServer()` (เลิกผสมผล `/projects` กับ mock แบบเดิม)
- ตาม `AGENTS.md`: ห้ามแตะ `backend/`, `backend/db/` (schema/migration), `frontend/build/`, `.env` / config, และห้ามเพิ่ม/อัปเดต dependency — เว้นแต่ได้รับอนุญาตชัดเจนในเทิร์นนั้น

## Commands

```bash
# frontend (ใช้งานหลักใน phase นี้)
cd frontend
npm start                                   # http://localhost:3000/PROJECT-MANAGEMENT
CI=true BUILD_PATH=../../build-check npm run build   # ตรวจ build — warning = error · ต้องมี BUILD_PATH นอก repo (ดู Gotchas)
CI=true npx react-scripts test --watchAll=false                               # unit test ทั้งหมด (Jest, *.test.js ใน src/)
CI=true npx react-scripts test --watchAll=false src/utils/notificationCenterUtils.test.js   # ไฟล์เดียว
npx playwright test                         # e2e ใน frontend/tests/ (playwright.config.js เปิด npm start ที่ :3000 ให้เอง, ใช้ server เดิมถ้ารันอยู่)
npx playwright test tests/projects.spec.js  # ไฟล์เดียว
npx eslint src                              # lint (config = eslintConfig ใน package.json · build CI=true ถือ warning เป็น error)
CI=true REACT_APP_DATA_SOURCE=api REACT_APP_API_ORIGIN=http://localhost:3011 BUILD_PATH=../../build-api npm run build   # build โหมด api

# backend
cd backend
npm run dev          # nodemon, port 3011 · API ที่ /PROJECT-MANAGEMENT/api
npm run db:apply     # รัน db/schema.sql ผ่าน mysql2 (เครื่อง server ไม่มี mysql CLI) — รันซ้ำได้
npm run db:seed      # ⚠️ ล้างทุกตาราง แล้วใส่ข้อมูลจาก frontend/src/data/mockData.js (dev เท่านั้น) · SEED_PASSWORD=… -- --yes ไม่ถาม
npm run db:seed -- --org-only   # ใส่เฉพาะโครงองค์กร / role / สังกัด โดยไม่ลบข้อมูล (DB ทดลองใช้ · รันบน production ได้)
npm run db:reset -- --keep <userid>   # ⚠️ ล้างทุกตาราง (รวมโครงองค์กร) เหลือบัญชีนี้เป็น ADMIN · สำรอง JSON ไว้ที่ ../../PROJECT_MANAGEMENT_db_backup ก่อนลบ · ลิสต์ตารางต้องตรงกับ seedMock.js
npm run user:add -- <userid> "<ชื่อ>" [ADMIN|MANAGEMENT|USER]   # + user:passwd | user:disable | user:card | user:role | user:list
npm test                          # unit test กฎ pure (node:test ในตัว — backend/test/*.test.js) ไม่ต้องมี DB
SEED_PASSWORD=… npm run smoke     # ทดสอบ API ทั้งระบบกับ DB dev (server ต้องรันอยู่ · seed ใหม่ก่อน · SMOKE_API เปลี่ยน URL)
npm run worker                    # ตัวส่ง Telegram (เปิดตามค่า TELEGRAM_*_WORKER_ENABLED) · worker:central = Bot กลางอย่างเดียว
npm run token:create -- <userid> "<ชื่อ>"   # token อ่านอย่างเดียว pmt_… (MCP) · token:list | token:revoke
npm run repo:link -- <projectId> <github|gitlab|gitea|generic> <owner/repo>   # ผูก repo กับโปรเจกต์ (webhook) · repo:list | repo:unlink

# MCP (อ่านอย่างเดียว ไม่มี dependency) — คู่มือ mcp/README.md
PM_API_BASE=http://localhost:3011/PROJECT-MANAGEMENT/api PM_TOKEN=pmt_… node mcp/server.js
```

`package.json` ฝั่ง frontend ไม่มี script `test` — เรียก `react-scripts test` ตรงตามข้างบน · Playwright spec ดัก `**/PROJECT-MANAGEMENT/api/**` (หรือ `api/projects**`) ให้ abort เพื่อบังคับ mock mode · บัญชีตัวอย่างที่เทสใช้: `emp-008` / `emp-009` = ADMIN (เห็นทุกโปรเจกต์), `emp-005` = Management ทั้ง Division Engineering, `emp-007` = Management เฉพาะ Section dept-2, `emp-001` = USER (เห็น 3 โปรเจกต์) — เทสที่ fix จำนวนโปรเจกต์/คนต้องคิดตามผู้ใช้ที่ login

## Architecture

**Frontend** (CRA 5, React 19, react-router 7, react-bootstrap, ไฟล์ `.js`)
- `src/index.js` — ที่เดียวที่ import CSS ระดับแอป: bootstrap → `styles/tokens.css` → `index.css` → `styles/*.css` อื่น (ลำดับสำคัญ — tokens ต้อง override bootstrap) · component บางตัว import CSS ของตัวเอง (`Workload.js`, `ProjectCard.js`, `project-detail/ProjectDetail.js`, `DonutChart/`, `BudgetBarChart/`)
- `src/App.js` — `<Router basename={APP_BASE}>` → `NotificationCenterProvider` → `MockDataProvider` → routes ใต้ `<Layout>` (sidebar `components/nav.js` + `Header.js`) · `projects/:projectId` (`project-detail/ProjectDetail.js`, workspace หลายแท็บ) **อยู่ใต้ Layout ด้วย** (เดิมอยู่นอก → navbar หาย) · CSS `.app-main > .project-detail` ยืดพื้นหลังเต็ม · จอ < 992px sidebar = แถบบน sticky + ปุ่ม ☰ (`.app-menu-toggle` rule พื้นฐานต้องอยู่ก่อน media query ใน `index.css`)
  - `App` → providers → `RoutedApplication` (login modal + routes ทั้งหมด) — merge 2 ครั้ง (`7bf7dd1`, `0fbda44`) เคยทำให้ส่วนนี้หลุดจนเมนูตกไป 404 (แก้แล้ว 2026-11-19) ระวังตอน resolve conflict ใน `App.js` / `Header.js`
- login (mock): `utils/session.js` เก็บ `{ employeeId }` / `{ guest: true }` ใน sessionStorage (`mecha.session`) — modal เด้งครั้งเดียวต่อแท็บ ทุกหน้า, login ด้วยรหัสพนักงานจาก employees ใน context (รวมผู้ใช้ที่เพิ่มใหม่ · รหัสผ่านอะไรก็ได้ใน mock) แล้ว `setActorId()` · ออกจากระบบ = login ทับหน้าเดิม (ใช้เปลี่ยนผู้ใช้ — **ไม่มีตัวเลือก "ดูในฐานะ" แล้ว**) · Playwright ข้าม modal ด้วย `tests/helpers/session.js loginAs()` และเปลี่ยนผู้ใช้กลางเทสด้วย `switchUser(page, id)` · ต่อ `POST /auth/login` จริงให้เก็บ token ที่ไฟล์นี้ที่เดียว
- **บอร์ด / ไฟล์แนบ สองโหมด:** บอร์ด mock = localStorage · api = `utils/boardStore.js *Remote` → `backend/routes/boards.js` (ตาราง `boards`, เนื้อหาเป็น JSON ก้อนเดียว, `version` กันเขียนทับ = 409, router parse JSON 15MB เอง — `index.js` ข้าม parser 2MB ให้) · `BoardCanvas` บันทึกหน่วง 800ms ผ่าน `saveCurrentBoard` จุดเดียว · ไฟล์แนบ mock = memory · api = อัปโหลดทันที `attachmentService.uploadAttachment` (`api.upload` raw body) → metadata ในงานมี `fileId` → `taskFlow.commit` / สร้างงานผูก `attachments.task_id` (เฉพาะไฟล์ของคนบันทึกที่ยังไม่ผูก) · ดาวน์โหลดผ่าน `api.download` (blob — `<a href>` แนบ token ไม่ได้) · `UPLOAD_PATH` ใน `.env` · ตารางใหม่ต้องเพิ่มใน `TABLES` ของ `seedMock.js` + `resetForTrial.js`
- **ปฏิทินบน Header:** `common/CalendarDropdown.js` · วันหยุดผ่าน `utils/useCompanyHolidays.js` ที่เดียว (mock = localStorage · api = `/company-holidays` + `/company-calendar` proxy Minebea) · กิจกรรมส่วนตัวเก็บในเบราว์เซอร์ทั้งสองโหมด · **กลุ่มเช็กลิสต์ / จัดลำดับ = โหมด mock เท่านั้น** (backend ไม่เก็บ — ซ่อนด้วย `!isApiMode`) · สร้าง / ลบบอร์ดใช้ `createBoardAnywhere` / `deleteBoardAnywhere` ใน `boardStore.js`
- **สมัคร / แตะบัตร (โหมด api เท่านั้น — mock ซ่อน):** `LoginModal` สลับ "รหัสพนักงาน | แตะบัตร" (`/auth/login-card`) + ลิงก์ "สมัครใช้งาน" → `auth/RegisterForm.js` (กฎ `utils/registration.js`) · สมัครแล้ว = `users.pending_approval = 1` + ปิดบัญชี → login ตอบ 403 · ADMIN อนุมัติที่ `/admin/users` (`MockDataContext.pendingUsers` แยกจาก `employees` — `apiSync loadSnapshot` แยกจาก `GET /users`) ด้วย `updateUser(id, { สังกัด, isActive: true })` · ปฏิเสธ `rejectUser` = `DELETE /users/:id` (เฉพาะ pending) · smoke สมัครได้ 10 ครั้ง/ชม./IP — รันซ้ำเร็ว ๆ ต้องรีสตาร์ต backend
- เมนู: `components/nav.js` `NAV` + `ADMIN_NAV` (กลุ่ม "ผู้ดูแลระบบ" ใน `Layout.js` แสดงเฉพาะ role ADMIN ของ mock — ต่อ login จริงใช้ role จาก `/auth/me`) · `mockOnly: true` = ซ่อนในโหมด api ทั้งเมนูและ route (เหตุการณ์ความปลอดภัย / ประวัติการส่งออก ยังเป็นข้อมูลตัวอย่าง) · โครงองค์กร `/admin/org` (`saveOrgItem` / `deleteOrgItem` ใน context · กฎ mock `utils/orgRules.js` = กฎ `backend/routes/org.js`) · บันทึกการตรวจสอบโหมด api = `ServerAuditLog` อ่าน `GET /logs`
- **สิทธิ์ / การเห็นข้อมูล:** role `ADMIN | MANAGEMENT | USER` + โครงองค์กร Division → Section (= `MOCK_DEPARTMENTS` + `divisionId`) → Team (`sectionId`) — คนหนึ่งอยู่ได้หลาย Section / ทีม · กฎทั้งหมดใน `utils/access.js` ที่เดียว (มีเทส) · **`MockDataContext` กรอง projects / tasks / deliverables / activity / taskWork / projectCosts / notifications ตามผู้ใช้ปัจจุบันก่อนส่งออก (state ดิบอยู่ใน `stateRef` ไว้ validate) — หน้าใหม่ไม่ต้องกรองซ้ำ** · ปุ่มที่ต้องสิทธิ์ใช้ `useMockData().access` (`canManage` / `ownsByScope` / `roleIn` / `isAdmin`) · Workload ใช้ `peopleInView` ไม่ใช่ `employees` · ผู้เยี่ยมชม = เห็นแค่ public · หน้าผู้ดูแลห่อ `admin/RequireAdmin.js` · จัดการผู้ใช้ `/admin/users` (`createUser` / `updateUser` ใน context)
- พนักงานเป็น state ใน context แล้ว — **ห้าม import `MOCK_EMPLOYEES` ตรงใน component** ใช้ `useMockData().employees` หรือ `data/employeeStore.js currentEmployees()` (helper นอก React) · บัญชีที่ปิด (`isActive: false`) login ไม่ได้และไม่ขึ้นในรายชื่อให้เลือกคนใหม่
- `context/MockDataContext.js` — แหล่งข้อมูลกลาง (projects, tasks, deliverables, employees, activities, `taskWork` = ความคิดเห็นต่องาน, `projectCosts`) + แจ้งเตือนงานอัตโนมัติ (`notifyTaskPerson`: มอบงาน / ส่งตรวจ / อนุมัติ / ขอแก้) + validation + การสร้าง activity log เมื่อ task เปลี่ยน · หน้าใหม่ต้องใช้ context นี้ ห้ามสร้าง state ข้อมูลซ้ำ (Reuse First)
- ชื่อสถานะงาน / ความสำคัญ: `utils/labels.js` ที่เดียว (ห้ามประกาศ map ใน component, ห้ามเก็บ `statusLabel` ใน task)
- **เช็กลิสต์:** แต่ละข้อมี `ownerId` (เลือกใน `TaskFormModal` — ว่าง = ผู้รับผิดชอบหลัก · แก้ใน `TaskDetailModal` ปุ่ม "แก้ไข") ต้องเป็นสมาชิกโปรเจกต์หรือผู้กระทำเอง (`checklistDiff` / `MockDataContext checklistOwnerAllowed`) · ไทม์ไลน์ (`ProjectTimeline.js`) มีแถวย่อยต่อข้อ: ติ๊กแล้ว = จุดเขียวที่ `completedAt` · ยังไม่เสร็จ = แถบจางเท่าช่วงงาน · **ไม่มีช่องกรอกวันรายข้อ** (Korn ตัดออกเพราะกรอกเยอะ — คอลัมน์ `task_checklist_items.due_date` / `dueDate` ใน API ยังรับอยู่แต่หน้าเว็บไม่ใช้ อย่าเพิ่มช่องกลับโดยไม่ถาม)
- **สถานะโปรเจกต์อัตโนมัติ:** `planning` ↔ `in_progress` ระบบตัดสินเองตามงาน (มีงานที่ไม่ใช่ `not_started` = `in_progress`) · ฟอร์มโปรเจกต์ให้เลือกแค่ อัตโนมัติ / พักไว้ / ยกเลิก · กฎ 2 ที่ต้องแก้คู่: `backend/services/projectRules.js autoProjectStatus` (เรียกผ่าน `taskFlow.syncProjectStatus` ทุกเส้นเขียนงาน) = `frontend/src/utils/projectStatus.js` (ใน `mockData.syncProjectsWithTasks` — หน้าเว็บไม่ส่ง PATCH โปรเจกต์เอง)
- เปิดใหม่: งาน `completed` → ปุ่ม "เปิดงานใหม่" (O / L + เหตุผล, `POST /tasks/:id/reopen-completed`) · เพิ่มงานในโปรเจกต์ `done` = เปิดโปรเจกต์ใหม่อัตโนมัติ (`in_progress` + closure กลับ `draft` ด้วย `reopenClosure` ใน `backend/services/projectRules.js` = `frontend/src/utils/projectClosure.js`) แล้วขอปิดใหม่ตามขั้นตอนเดิม
- รายละเอียดงานมีที่เดียวคือใน workspace — หน้าอื่น (ตารางงาน, หน้าหลัก "งานของฉัน") เปิดงานด้วย `navigate('/projects/:id', { state: { openTaskId } })` · แก้รายละเอียดงานผ่าน `TaskFormModal` เท่านั้น
- กฎ UX ที่ตั้งใจไว้ (ฟอร์มสั้น, กดครั้งเดียว, ปิดโปรเจกต์ 2 ขั้น) และเหตุผล: `docs/ux-review.md` — อ่านก่อนเพิ่มฟิลด์บังคับหรือขั้นยืนยัน
- **ข้อมูลผู้บริหารได้จากการกดปุ่มปกติ ไม่มีฟอร์มรายงาน** — สูตรทั้งหมดใน `utils/executiveMetrics.js` (pure, มีเทส): `projectHealth` (ปกติ/เสี่ยง/ล่าช้า คำนวณเอง → `common/HealthBadge.js`), `projectSpend` (งบ `plannedBudget` + ยอดจ่าย `MockDataContext.projectCosts` กรอกเดือนละช่องใน `ProjectOverview` BudgetPanel), `pendingDecisions`, `statusDurations` / `averageCycle` (เวลาที่งานอยู่แต่ละสถานะ — `MockDataContext.updateTask` ต่อท้าย `task.statusHistory` เองทุกครั้งที่สถานะเปลี่ยน) · **ไม่มีชั่วโมงในระบบแล้ว** ทั้งวางแผนและจริง (อย่าเพิ่มกลับ) · Workload = `utils/workload.js memberWorkloadSummary`: แต้มตาม `task.size` (เล็ก 1 / กลาง 3 / ใหญ่ 8) × ส่วนเช็กลิสต์ที่ยังไม่ติ๊ก · **งานมีเช็กลิสต์ = แต้มแบ่งต่อข้อ นับให้เจ้าของรายการ (`checklistShare`) แทนร่วมทำ ½** · ร่วมทำ ½ (งานไม่มีเช็กลิสต์), รอเขาตรวจ ¼ · สูตรย่อซ้ำที่ `mcp/lib/workload.js` แก้ต้องแก้คู่ · เทียบค่ากลางทีม (เกณฑ์ใน `WORKLOAD_RULES`) — ใช้ที่หน้า Workload / กล่องหน้าหลัก / หน้ารายงาน · งานตรวจเอง (reviewer = assignee) จบด้วย "ทำเสร็จ" (`task_completed_self_review`) · รายละเอียดงานเป็นแผงเดียว (`TaskDetailModal` — ไม่มีหน้าทำงานแยก) · ปุ่ม "แจ้งติดปัญหา" ตั้ง `task.blocked` · หน้าแสดงผลรวม: `reports/ExecutiveOverview.js` บนหน้ารายงาน
- `context/NotificationCenterContext.js` + `data/notificationCenterMockData.js` + `utils/notificationCenterUtils.js` — ระบบแจ้งเตือน · กระดิ่งใน `Header.js` รวมแจ้งเตือนนี้กับ `useMockData().notifications` (แจ้งเปลี่ยนผู้รับผิดชอบงาน กรองตาม `actorId`)
- `utils/api.js` — ตัวเรียก backend ตัวเดียว (`api.*`, `useLoad` กัน response เก่าทับใหม่ด้วย requestId) · `utils/config.js` — `API_ORIGIN`, `APP_BASE`, `PROJECT_STATUSES`, `PROJECT_CATEGORIES`, `TASK_CATEGORIES`
- สี: ตัวแปรใน `styles/tokens.css` เท่านั้น (`--blue`, `--workspace-*`, `--chart-*`, `--task-urgent-*`) · สีกราฟผ่าน `utils/categoryColors.js`

**Backend** (Express 4 CommonJS + mysql2/MariaDB 10.3) — ไม่มี test framework, ทดสอบด้วยสคริปต์ fetch กับ DB dev จริง
- ชั้นละไฟล์: `routes/<หมวด>.js` (`wrap` + `res.json`, `AppError`) → `services/<หมวด>.js` (กฎ + `view()` snake→camel; entity เล็กรวมใน `services/views.js`) → `db/<หมวด>.js` (SQL parameterize ที่เดียว)
- auth ลอกจาก `MECHA2_QC_GAUGE_SYSTEM`: `services/auth.js` (bcryptjs, JWT, `publicUser` ไม่มี password/rfid), `middleware/auth.js` (`requireLogin` / `requireAdmin` / `optionalLogin` = guest ได้ `req.user = null` — ค้น DB ทุก request), `middleware/rateLimit.js`, `routes/auth.js`, `routes/users.js` (ADMIN), `scripts/user.js` · login ด้วย `userid` (รหัสพนักงาน = `employeeId` ฝั่ง frontend) ไม่มีคอลัมน์ username
- **visibility ที่เดียว `services/visibility.js`** (`visibleWhere` = เห็น · `manageWhere` = จัดการได้ → คอลัมน์ `can_manage` ใน `db/projects.js`) — กฎเดียวกับ `frontend/src/utils/access.js` (แก้ต้องแก้ทั้งคู่) · MANAGEMENT ได้ `req.user.scopeSectionIds` จาก `middleware/auth.js` · ทุก query ที่อ่านโปรเจกต์ต้องผ่าน · ข้อมูลลูกรายโปรเจกต์ไม่เช็คสิทธิ์เอง → `mustSee()` ก่อนเสมอ (เส้นรวม `*Visible` กรองเอง) · ไม่มีสิทธิ์เห็น = 404
- **เส้นเขียน:** กฎ pure ใน `services/projectRules.js` / `taskRules.js` / `checklistDiff.js` / `permissions.js` (มีเทส) · ลำดับเขียนงานใน `services/taskFlow.js` (withTx → ล็อก → rules → เขียน → activity → แจ้งเตือน → reset การขอปิด) · server สร้าง statusHistory / reviewHistory / แจ้งเตือนเอง ไม่เชื่อหน้าเว็บ · ปิดโปรเจกต์ = Owner / Lead ตัวจริงเท่านั้น
- integration: `routes/integrations.js` + `services/gitWebhook.js` (ลายเซ็น GitHub / GitLab / Gitea · `req.rawBody` จาก `express.json({ verify })` ใน `index.js`) · `GIT_WEBHOOK_SECRET` ว่าง = 503 · CVAT ยังเป็นแผนใน `docs/integrations/cvat.md`
- **Telegram (โหมด api เท่านั้น · nav `apiOnly`):** Bot กลาง (`/admin/telegram`, `centralTelegram*` / ตาราง `central_telegram_*`) + Bot ส่วนตัว (`/notifications/telegram`, `telegram*`) · API แค่เข้าคิวผ่าน `services/telegramEvents.js` (เรียกจาก `taskFlow.commit` + `routes/projects.js` ที่เดียว — ใน SAVEPOINT คิวพังไม่ล้มงาน ยกเว้น deadlock) · ส่งจริงโดยโปรเซสแยก `backend/worker.js` · ไม่มี `TELEGRAM_TOKEN_ENCRYPTION_KEY` = ปิดทั้งระบบ (`middleware/telegramReady.js` 503) · เพิ่ม activity type ที่ต้องแจ้ง = เพิ่มใน `TASK_EVENT_MAP` · เทสที่โหลด `db/pool` ต้อง require `test/helpers/testEnv` บรรทัดแรก · **ห้ามเปิด worker ด้วย `.env` จริงตอนทดสอบ** (ส่งข้อความจริง)
- metrics โปรเจกต์คำนวณตอนอ่าน (subquery ใน `db/projects.js` + `services/projects.js metrics()`) สูตรเดียวกับ `calculateProjectMetrics()` ฝั่ง frontend
- คอลัมน์ JSON (history, allocations, attachments, closure, activity meta) parse ที่ `utils/json.js` · `GROUP_CONCAT` → array ด้วย `splitList`
- `config/env.js` อ่าน `.env` ที่เดียว · REQUIRED: `DB_HOST/DB_USER/DB_NAME/JWT_SECRET` (ขาด = exit 1) · `/health` ตอบ `db: up|down` · กฎ backend ละเอียดใน `coding-rules.md`

## ⚠️ ค่าที่ต้องตรงกันหลายที่

- `APP_BASE = /PROJECT-MANAGEMENT`: `backend/config/env.js` (+ `.env`) · `frontend/src/utils/config.js` · `homepage` ใน `frontend/package.json` · config Apache (นอก repo) · URL ใน `frontend/tests/*.spec.js`
- สถานะโปรเจกต์ (`planning | in_progress | on_hold | done | cancelled`): `backend/db/schema.sql` · `backend/services/projects.js` · `frontend/src/utils/config.js` · สี `.status-<key>` ใน `frontend/src/index.css`
- สถานะ task (`not_started | in_progress | pending_review | completed`): `MockDataContext.js` · `backend/db/schema.sql` · `backend/services/tasks.js`
- role (`ADMIN | MANAGEMENT | USER`): `backend/db/schema.sql` (ENUM) · `backend/services/auth.js ROLES` · `frontend/src/utils/access.js` · `utils/labels.js USER_ROLE_LABELS`
- shape ของ entity: `frontend/src/data/mockData.js` ↔ `backend/services/*.js view()` ↔ `docs/api-contract.md`

## Gotchas

- root `.gitignore` มี `*.html` — ไฟล์ HTML **ใหม่** จะไม่ขึ้น git (`frontend/public/index.html` ถูก track ไว้ก่อนแล้วจึงยังขึ้น) · `frontend/build/` ถูก track อยู่ (ทั้งที่ skill บอกให้ ignore) — ห้ามแก้ตาม `AGENTS.md`
- **DB user ของระบบไม่มีสิทธิ์ DROP** (มีแค่ SELECT/INSERT/UPDATE/DELETE/CREATE/ALTER) → ห้ามใช้ `DROP` / `TRUNCATE` ใน schema หรือสคริปต์ · เปลี่ยนโครงตารางด้วย `ALTER TABLE … ADD/DROP COLUMN IF EXISTS` (ดูบล็อกอัปเกรด `projects` ใน schema.sql) · seed ใช้ `DELETE` + `ALTER … AUTO_INCREMENT`
- **DB `mecha_project_management` (192.168.3.18) มีข้อมูลทดลองใช้จริงของ Korn แล้ว (ตั้งแต่ 2026-11-30)** — ห้าม `db:seed` / `db:reset` / smoke ที่ต้อง seed ใหม่ · ทดสอบ API ด้วยผู้ใช้ชั่วคราว `zz-*` แล้วลบแถว + ไฟล์ใน `UPLOAD_PATH` ที่สร้างทิ้งให้หมด
- คอลัมน์ DATE ฝั่ง backend อ่านด้วย `DATE_FORMAT(…, '%Y-%m-%d')` — ไม่งั้น mysql2 แปลงเป็น Date แล้ว timezone เลื่อนวัน
- Playwright `reuseExistingServer` (นอก CI): ถ้ามี `npm start` โหมด api รันที่ :3000 อยู่ (Korn ใช้ `.env.development.local`) เทสจะไปใช้ตัวนั้นแล้วพัง — รันด้วย config แยกพอร์ต (`PORT` อื่น + `REACT_APP_DATA_SOURCE=mock`) หรือ `CI=true` · เทส "Executive data: Owner ใส่งบ…" ใน `projects.spec.js` fail เป็นครั้งคราวตอนรันหลาย worker (กดแก้ไขก่อนหน้าเปลี่ยนเสร็จ) — รันเดี่ยวผ่าน
- `frontend/src/context/MockDataContext.session.test.js` บรรทัด 16 มี `x` หลุด (`);x`) → `npx eslint src` ทั้งโฟลเดอร์ error — lint เฉพาะไฟล์ที่แก้ หรือลบตัว `x` (ถาม Korn ก่อน)
- Playwright หลายเทสใน `projects.spec.js` ผูกกับวันที่ (dueDate 2026-12-20) — รันหลังวันนั้นจะ fail ทั้งที่โค้ดไม่พัง · ต้องตรึงเวลาเบราว์เซอร์ไว้ราว 2026-12-03
- Playwright: โปรเจกต์ 1 ใน mock data มีงานตัวอย่าง 8 งาน (ถึง 2026-12-15 — งานที่วันอยู่นอกช่วงนี้ไม่ขึ้นไทม์ไลน์) — เทสที่ต้องการ workspace ว่างใช้โปรเจกต์ 5 / 3 · `npm run build` จะล้าง `frontend/build/` (ถูก track) ก่อน compile — ตรวจ build ด้วย `BUILD_PATH=<นอก repo>` แทน
- `README.md` หัวข้อ 7 (แบบฝึก "เพิ่มหมวด tasks") เขียนตอนโครงเปล่า — ตอนนี้มี `components/Tasks.js` + route `/tasks` (mock) แล้ว ทำตามตรง ๆ จะชนไฟล์เดิม
- `frontend.zip` ที่ root ถูก track ไว้ใน git — เป็นไฟล์สำรอง ไม่ใช่ source อย่าแก้หรืออ้างอิง
- `docs/images/*.png` ใน README แคปจากโครงเปล่า (2026-10-20) — หน้าตาปัจจุบันเปลี่ยนไปแล้ว

## กฎของ Korn

- คอมเมนต์ภาษาไทย บรรทัดแรกของไฟล์บอก path + หน้าที่ · UI / ข้อความ error ไทย · โค้ด / ตัวแปร / commit อังกฤษ
- **ห้าม git add / commit / push / switch / stash / reset เอง** — จบงานสรุปไฟล์ใหม่ / แก้ / ลบ · อัปเดต `CHANGELOG.md` (`## [Unreleased]`, ภาษาไทย) ทุกครั้งที่แก้
- หยุด dev server ให้ kill เฉพาะ PID ที่ตัวเองเปิด ห้าม `taskkill /IM node.exe`
