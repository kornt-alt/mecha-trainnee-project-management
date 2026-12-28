# API Contract — MECHA Project Management

สัญญากลางระหว่าง **frontend** (น้องฝึกงาน, ตอนนี้ใช้ mock ผ่าน `frontend/src/context/MockDataContext.js`) กับ **backend** (`backend/`)
ตอนเชื่อม API จริง ("Phase API Integration") ให้แทนที่ข้อมูลใน `MockDataContext` ด้วยเส้นในเอกสารนี้ — **shape ของ JSON = shape ของ mock data ปัจจุบัน** หน้าเว็บจึงแทบไม่ต้องแก้

- Base URL: `{API_ORIGIN}/PROJECT-MANAGEMENT/api` (เรียกผ่าน `frontend/src/utils/api.js` เท่านั้น)
- Error: HTTP status 4xx/5xx + `{ "error": "ข้อความภาษาไทย" }` เสมอ
- วันที่ (date) = `"YYYY-MM-DD"` · เวลา (timestamp) = ISO 8601 UTC เช่น `"2026-11-12T02:40:00.000Z"`
- id ของพนักงานเป็น string (`"emp-001"`) · id อื่นเป็นตัวเลข — ฝั่งหน้าเว็บเทียบด้วย `String(id)` อยู่แล้ว
- สถานะ: ✅ ทำแล้ว — Phase A (อ่าน + login) และ Phase B (เส้นเขียน + โครงองค์กร, 2026-11-30) ครบทุกเส้นในเอกสารนี้
- รหัสสถานะ: มองไม่เห็นโปรเจกต์ = **404** · เห็นแต่ไม่มีสิทธิ์ทำ = **403** · สถานะ / ข้อมูลขัดกัน = **409** · ข้อมูลผิดรูป = **400**
- หน้าเว็บเลือกโหมดด้วย `REACT_APP_DATA_SOURCE=api` ตอน build (`frontend/src/utils/dataSource.js`) — ไม่ตั้ง = mock เหมือนเดิม

---

## 1. Authentication

ส่ง token เป็น header `Authorization: Bearer <token>` · token อายุ `JWT_HOURS` ชั่วโมง (default 12)

| สถานะ | Method | Path | Body | Response |
|---|---|---|---|---|
| ✅ | POST | `/auth/login` | `{ userid, password }` | `{ token, user }` · ผิด = 401 ข้อความเดียวทุกกรณี · รหัสผ่านถูกแต่บัญชีรออนุมัติ = **403** "รอผู้ดูแลระบบอนุมัติ" |
| ✅ | POST | `/auth/login-card` | `{ rfid }` | `{ token, user }` · ค้นจากรหัสบัตรอย่างเดียว ไม่ใช้รหัสพนักงานแทน · บัตรของบัญชีรออนุมัติ = 403 |
| ✅ | POST | `/auth/register` | `{ userid, password, name, departmentId, position?, email?, rfid? }` | `201 { ok: true, pending: true }` · **บัญชีรอ ADMIN อนุมัติ** (`isActive: false`, `pendingApproval: true`) · แจ้งเตือน ADMIN ทุกคน · role `USER` เสมอ · userid เป็นตัวเล็ก ≤ 20 · `departmentId` (Section) บังคับ · rfid ≤ 50 · รหัส / บัตรซ้ำ = 409 |
| ✅ | GET | `/auth/me` | — | `{ user }` · ใช้ตอนเปิดแอปเช็คว่า token ยังใช้ได้ + role ล่าสุด |
| ✅ | POST | `/auth/logout` | — | `{ ok: true }` (บันทึก log — ฝั่งหน้าเว็บลบ token เอง) |

`user` = `{ userid, employeeId, name, role, position, departmentId, sectionIds, teamIds, scope }` — **`employeeId` คือค่าที่ใช้แทน `actorId` ใน MockDataContext** (ไม่มี password / รหัสบัตร)

token ส่วนตัวสำหรับสคริปต์ / MCP: `pmt_…` (สร้างด้วย `npm run token:create -- <userid> "<ชื่อ>"`) ส่งแบบ Bearer เหมือน JWT — เห็นข้อมูลเท่าเจ้าของ แต่**อ่านอย่างเดียว** (เส้นเขียนตอบ 403)

rate limit: login 10 ครั้ง / 15 นาที ต่อ IP+รหัสพนักงาน · บัตร 30 ครั้ง / 15 นาที ต่อ IP · สมัคร 10 ครั้ง / ชม. → `429` + header `Retry-After`

**สมัคร → อนุมัติ:** หน้าต่าง login (โหมด api) มี "สมัครใช้งาน" (`components/auth/RegisterForm.js` — มีช่องแตะบัตรเก็บรหัส ไม่บังคับ) และปุ่มสลับ "รหัสพนักงาน | แตะบัตร" (`LoginModal.js` → `/auth/login-card`) · ADMIN อนุมัติที่ `/admin/users` การ์ด "คำขอสมัครใช้งาน" = `PATCH /users/:userid` พร้อมสังกัด + `isActive: true` (ล้าง pending ให้เอง) · ปฏิเสธ = `DELETE /users/:userid` · CLI: `npm run user:passwd` เปิดบัญชี + ล้าง pending ได้ด้วย

### ผู้ใช้ (ADMIN เท่านั้น)

| สถานะ | Method | Path | หมายเหตุ |
|---|---|---|---|
| ✅ | GET | `/users` | รวม `rfid`, `email`, `isActive`, `pendingApproval`, `sectionIds`, `teamIds`, `scope` · คำขอสมัครที่รออนุมัติอยู่ในรายการนี้ด้วย (`pendingApproval: true`) — หน้าเว็บแยกเป็น `MockDataContext.pendingUsers` |
| ✅ | PATCH | `/users/:userid` | `{ name?, role?, position?, departmentId?, email?, isActive?, rfid?, password? }` · `rfid: ""` = ถอดบัตร · ลดสิทธิ์ / ปิดบัญชีตัวเองไม่ได้ (409) · รับ `sectionIds` / `teamIds` / `scope` (ตรวจใหม่ทั้งชุด — Management ต้องมีขอบเขต) |
| ✅ | DELETE | `/users/:userid` | ปฏิเสธคำขอสมัคร — ลบได้เฉพาะบัญชี `pendingApproval` (อื่น ๆ = 409 ให้ปิดบัญชีแทน) · `{ ok: true }` |
| ✅ | POST | `/users` | ADMIN สร้างบัญชี `{ userid, password (≥ 6), name, role?, position?, departmentId?, sectionIds?, teamIds?, scope?, email?, rfid? }` · รหัสซ้ำ / บัตรซ้ำ = 409 |
| ✅ | GET | `/org` | `{ divisions, sections, teams }` สำหรับฟอร์มผู้ใช้ / โปรเจกต์ / หน้าสมัคร (guest อ่านได้) |
| ✅ | POST | `/org/:kind` | ADMIN · kind = `divisions` `{ name, code? }` · `sections` `{ name, divisionId, code? }` · `teams` `{ name, sectionId }` → `201 { id, divisions, sections, teams }` · id ออกให้ `div-N` / `dept-N` / `team-NNN` |
| ✅ | PATCH | `/org/:kind/:id` | ADMIN · ส่งเฉพาะที่จะแก้ (Section ย้าย Division ได้ / ทีมย้าย Section ได้) → `{ id, …org }` |
| ✅ | DELETE | `/org/:kind/:id` | ADMIN · ยังมีของอ้างถึง = **409** บอกจำนวน (Division: Section ข้างใต้ · Section: ทีม / ผู้ใช้ที่สังกัด / โปรเจกต์) · ลบทีม = สมาชิกภาพหายไปด้วย → `{ id, …org }` |
| ✅ | GET | `/boards` | login · หัวบอร์ดที่เห็น (เจ้าของ / อยู่ใน collaborators / public) **ไม่มีเนื้อหา** · มี `canEdit`, `isOwner`, `version` |
| ✅ | GET | `/boards/:id` | บอร์ดเต็ม `{ id, title, visibility, projectId, ownerId, collaborators: [{ userId, role: edit\|view }], items, groups, connectors, comments, viewport, version, canEdit, isOwner }` · มองไม่เห็น = 404 |
| ✅ | POST | `/boards` | `{ id (board-…), title, visibility, projectId?, collaborators?, items… }` → 201 · ผู้สร้าง = เจ้าของ · คนที่เชิญต้องมีบัญชีที่เปิดอยู่ · body ≤ 15MB (รูปเป็น data URL) |
| ✅ | PUT | `/boards/:id` | `{ ...บอร์ด, version }` · แก้ได้: เจ้าของ / collaborator `edit` (อื่น ๆ 403) · ไม่ใช่เจ้าของเปลี่ยน visibility / collaborators / projectId ไม่ได้ (server คงค่าเดิม) · version ไม่ตรง = **409** · คืนบอร์ดพร้อม version ใหม่ |
| ✅ | DELETE | `/boards/:id` | เจ้าของเท่านั้น |
| ✅ | POST | `/attachments?name=<ชื่อไฟล์>` | login · body = ไฟล์ดิบ, `Content-Type` = ชนิดไฟล์ (ชุดเดียวกับ `attachmentService.ALLOWED_TYPES`) · ≤ 10MB → `201 { id, name, type, size }` · เก็บที่ `UPLOAD_PATH` ชื่อสุ่ม |
| ✅ | GET | `/attachments/:id[?inline=1]` | ดาวน์โหลด (ชื่อไฟล์เดิม RFC 5987) · ผูกงานแล้ว = เห็นโปรเจกต์ของงาน · ยังไม่ผูก = คนอัปโหลดเท่านั้น · อื่น ๆ 404 · ผูกอัตโนมัติตอนบันทึกงานที่มี `attachments[].fileId` (ไฟล์ของคนบันทึกเองที่ยังไม่ผูก) |
| ✅ | GET | `/logs?q=&action=&before=&limit=` | ADMIN · บันทึกการตรวจสอบ (ตาราง `logs`) ใหม่ → เก่า → `{ items: [{ id, action, targetId, targetType, comment, createdAt }], hasMore }` · `action` = ขึ้นต้นด้วย (`LOGIN_FAILED`, `USER_`, `ORG_` …) · `before` = id สุดท้ายของหน้าก่อน · limit ≤ 200 |

**หน้าเว็บ:** `/admin/org` (`components/admin/OrgManagement.js` → `MockDataContext.saveOrgItem` / `deleteOrgItem`, กฎ mock `utils/orgRules.js`) · `/audit-log` โหมด api อ่าน `GET /logs` (`notifications/ServerAuditLog.js`) · `/admin/users` (`components/admin/UserManagement.js`) เรียก `MockDataContext.createUser` / `updateUser` — โหมด api ยิงเส้นข้างบนตรง (รอผล server) · โหมด mock ใช้กฎเดียวกันใน memory

shape ผู้ใช้ที่หน้าเว็บใช้ (= `GET /users`):
```json
{ "id": "emp-007", "name": "Wichai Prasertkul", "position": "Control Engineer", "email": "…",
  "role": "MANAGEMENT", "isActive": true, "rfid": null,
  "departmentId": "dept-2", "sectionIds": ["dept-2"],
  "scope": { "divisionIds": [], "sectionIds": ["dept-2"] } }
```
- `role` = `ADMIN | MANAGEMENT | USER` (ENUM `users.role` + `services/auth.js ROLES`)
- `departmentId` = Section หลัก (อยู่ใน `sectionIds` เสมอ) · ทีมเก็บที่ `team.memberEmployeeIds` (คนหนึ่งอยู่ได้หลายทีม)
- `scope` ใช้เฉพาะ MANAGEMENT: ติ๊ก Division = ทุก Section ข้างใต้ · ต้องมีอย่างน้อย 1 อัน

ADMIN คนแรก: `npm run user:add` หรือ `npm run user:role -- <userid> ADMIN` บนเครื่อง server

---

## 2. ใครเห็นอะไร (visibility)

| ผู้ใช้ | เห็นโปรเจกต์ |
|---|---|
| guest (ไม่ส่ง token / token หมดอายุ) | `visibility = "public"` เท่านั้น |
| USER | public + private ที่ตัวเองเป็น Project Owner (`managerId`) / Team Lead (`teamLeadId`) / สมาชิก (`teamMemberIds`) |
| MANAGEMENT | แบบ USER + private ใน **ขอบเขต** (`scope`): (ก) `project.sectionIds` ตรงกับขอบเขต **หรือ** (ข) Owner / Lead / สมาชิกคนใดสังกัด Section ในขอบเขต (สังกัด = `sectionIds` + Section ของทีมที่อยู่) — ในขอบเขต = **สิทธิ์เท่า Project Owner** (แก้ไข / จัดการสมาชิก / สร้างงาน / อนุมัติแทน) ยกเว้นขั้นตอนปิดโปรเจกต์ที่ยังเป็นของ Owner / Lead ตัวจริง |
| ADMIN | ทั้งหมด (และสิทธิ์เท่า Owner ทุกโปรเจกต์) |

- **โครงองค์กร**: Division → Section (= ตาราง `departments` + `division_id`) → Team (`teams.section_id`) · คนหนึ่งอยู่ได้หลาย Section / หลายทีม
  - ตาราง: `divisions`, `departments.division_id`, `user_sections (userid, department_id)`, `team_members (team_id, userid)`, `teams.section_id`, `management_scopes (userid, division_id NULL, department_id NULL)`, `project_sections (project_id, department_id)`
- กฎเดียวกันสองฝั่ง: หน้าเว็บ `frontend/src/utils/access.js` (โหมด mock) · server `backend/services/visibility.js` (`visibleWhere` = เห็น, `manageWhere` = จัดการได้) — แก้กฎต้องแก้ทั้งสองไฟล์ · โหมด api หน้าเว็บไม่กรองซ้ำ (เชื่อ server)
- Workload / หน้าหลัก / รายงาน เห็นเฉพาะคนตาม `peopleInView`: ADMIN ทุกคน · MANAGEMENT คนในขอบเขต + คนในโปรเจกต์ที่เห็น · USER คนในโปรเจกต์ที่เห็น

- โปรเจกต์ที่ไม่มีสิทธิ์เห็นตอบ **404** เหมือนไม่มีอยู่ (รวมเส้นลูก `/projects/:id/tasks` ฯลฯ)
- token หมดอายุบนเส้นอ่าน = กลายเป็น guest เงียบ ๆ (ไม่ 401) → หน้าเว็บควรเรียก `/auth/me` ตอนเปิดแอป
- กฎอยู่ที่ `backend/services/visibility.js` ที่เดียว

---

## 3. Entities (shape ที่ API ส่งออก)

### Employee — `GET /employees` ✅
```json
{ "id": "emp-001", "name": "Kittipat Samran", "departmentId": "dept-1",
  "department": "Mechanical Automation & Software", "position": "Trainee", "email": "kittipat.s@mecha.local" }
```
คำขอสมัครที่รออนุมัติไม่อยู่ในเส้นนี้ · login แล้วได้ทุกคนรวมบัญชีที่ปิด + `role`, `isActive`, `sectionIds`, `scope` (หน้าเว็บคิดสิทธิ์ / ซ่อนคนที่ปิดในตัวเลือก) · guest ได้เฉพาะบัญชีที่เปิด ไม่มี `email` · หน้าเว็บอ่านรายชื่อจาก `MockDataContext.employees` (state) และ helper นอก React ใช้ `data/employeeStore.js currentEmployees()` — ไม่มี component import `MOCK_EMPLOYEES` ตรงแล้ว

### Department — `GET /departments` ✅ · Team — `GET /teams` ✅ · Label — `GET /labels` ✅
```json
{ "id": "dept-1", "name": "Mechanical Automation & Software", "code": "MAS", "divisionId": "div-1" }
{ "id": "team-001", "name": "IT", "sectionId": "dept-1", "memberEmployeeIds": ["emp-001", "emp-002"] }
{ "id": "div-1", "name": "Engineering", "code": "ENG" }   // อยู่ใน GET /org
{ "id": 1, "name": "ด่วนลูกค้า", "color": "#2F5BD0" }
```

### Project — `GET /projects?status=` ✅ · `GET /projects/:id` ✅
```json
{ "id": 1, "name": "แดชบอร์ดสถานะสายการผลิต", "description": "…", "category": "ระบบองค์กร",
  "status": "in_progress", "priority": "high", "visibility": "public", "sectionIds": ["dept-1"],
  "departmentId": "dept-1", "managerId": "emp-008", "teamLeadId": "emp-009", "teamMemberIds": ["emp-008", "emp-009", "emp-002"],
  "owner": "Supachai Meesuk", "startDate": "2026-10-01", "dueDate": "2026-12-15",
  "plannedBudget": null, "requiresDeliverables": true, "deliverableDescription": "", "closure": null,
  "createdBy": "emp-008", "createdAt": "…", "updatedAt": null,
  "totalTasks": 8, "completedTasks": 3, "unfinishedTasks": 5, "progress": 38 }
```
- `status`: `planning | in_progress | on_hold | done | cancelled` (ตรง `PROJECT_STATUSES` ใน `frontend/src/utils/config.js`)
- `visibility`: `public | private` (ฟอร์มโปรเจกต์มีตัวเลือก · สร้างใหม่ = private) · `sectionIds` = Section ที่เกี่ยวข้อง (ไม่บังคับ)
- `owner` = ชื่อของ `managerId` (คำนวณ ไม่ได้เก็บ) · metrics คำนวณจากงานตอนอ่าน สูตรเดียวกับ `calculateProjectMetrics()`
- field ของ mock ที่ไม่ส่ง: `referenceAsOfDate`, `sampleLabel`, `memberPoolIds`, `displayStatusLabel` (ไม่มี component ใช้ / ใช้เป็น fallback ได้)

### Task — `GET /projects/:id/tasks` ✅
```json
{ "id": 4, "projectId": 1, "projectName": "…", "title": "…", "description": "…", "category": null,
  "status": "pending_review", "priority": "none", "assigneeId": "emp-002", "reviewerId": "emp-009",
  "collaborators": [], "startDate": "2026-10-25", "dueDate": "2026-11-12", "progress": 0, "estimatedHours": 0,
  "plannedAllocations": [{ "employeeId": "emp-002", "hours": 6 }],
  "assignmentHistory": [], "reviewHistory": [{ "action": "submitted", "actorId": "emp-002", "reviewerId": "emp-009", "timestamp": "…" }],
  "attachments": [], "labelIds": [],
  "checklist": [{ "id": 10, "title": "หน้ารายงานหลัก", "completed": true, "createdBy": "emp-002", "ownerId": "emp-002", "completedAt": "2026-11-02T03:00:00.000Z", "dueDate": null }],
  "reviewSubmittedBy": "emp-002", "reviewSubmittedAt": "…", "reviewLastReason": null,
  "blocked": null, "size": "medium",
  "statusHistory": [{ "status": "not_started", "at": "…", "by": "emp-008" }, { "status": "in_progress", "at": "…", "by": "emp-002" }],
  "createdBy": null, "createdAt": "…", "updatedAt": null }
```
- `status`: `not_started | in_progress | pending_review | completed`
- **ไม่ส่ง `statusLabel`** — หน้าเว็บแปลงจาก `status` เอง (`TaskBadges.js` `STATUS_LABELS`)

### Deliverable — `GET /projects/:id/deliverables` ✅
```json
{ "id": 1, "projectId": 1, "title": "คู่มือการใช้งาน", "description": "", "relatedTaskId": 7, "responsibleId": null,
  "dueDate": null, "status": "pending", "attachments": [], "createdAt": "…", "updatedAt": null }
```
`status`: `pending | in_progress | completed`

### Activity — `GET /projects/:id/activities` ✅ (ใหม่ → เก่า)
```json
{ "id": 1, "type": "task_review_submitted", "projectId": 1, "projectName": "…", "taskId": 4,
  "actorId": "emp-002", "timestamp": "…", "description": "ส่งงาน … เข้าตรวจ" }
```
field เสริมของแต่ละ type (เช่น `reason`) อยู่ระดับบนเหมือน `recordActivity()` ใน mock

### Notification (รายคน) — `GET /notifications` ✅ (ต้อง login)
```json
{ "id": 1, "employeeId": "emp-002", "title": "มีการเปลี่ยนผู้รับผิดชอบงาน", "message": "…",
  "projectId": 1, "taskId": 5, "unread": true, "createdAt": "…", "time": "20/11/2569 11:27:02" }
```
⚠️ คนละระบบกับศูนย์แจ้งเตือน (`NotificationCenterContext` — security / audit / export) ซึ่ง**ยังเป็น mock และไม่อยู่ในสัญญานี้**

---

## 4. Phase B — เส้นเขียน ✅ (ย้ายกฎจาก MockDataContext — 2026-11-30)

กฎอยู่ที่: `services/projectRules.js` (โปรเจกต์ + ปิดโปรเจกต์) · `services/taskRules.js` (งาน) · `services/checklistDiff.js` · `services/permissions.js` · ลำดับเขียนงาน `services/taskFlow.js` · unit test `backend/test/rules.test.js` (`npm test`) · ทดสอบทั้งระบบ `npm run smoke`

เส้นเพิ่มจากตารางเดิม:
- เส้นรวมสำหรับหน้าเว็บโหลดครั้งเดียว / MCP (กรองสิทธิ์เหมือนรายโปรเจกต์): `GET /tasks?projectId=&assigneeId=&status=&overdue=1` · `GET /tasks/comments` · `GET /deliverables` · `GET /activities?limit=` · `GET /costs`
- `GET /tasks/:id` · `PUT /tasks/:id/checklist { items }` = ส่งเช็กลิสต์ทั้งชุด (หน้าเว็บใช้ — รายการที่ไม่มี id จริงคือรายการใหม่ · ตอบ `insertedChecklist: [{ tempId, id }]`)
- ทุกเส้นเขียนงานตอบงานตัวเต็ม · server สร้าง `statusHistory` / `reviewHistory` / `progress` / แจ้งเตือน / activity เอง **ไม่เชื่อค่าที่หน้าเว็บส่ง**
- สิทธิ์ที่เอกสารเดิมไม่ได้ระบุ (ตัดสินแล้ว): สร้างโปรเจกต์ = ผู้ใช้ที่ login ทุกคน (ไม่ระบุ Owner = ผู้สร้าง · ผู้สร้างเป็นสมาชิกเสมอ) · สิ่งส่งมอบ = สมาชิก / ผู้จัดการในขอบเขต · ป้าย = ผู้ใช้ที่ login

กติกาทั่วไป:
- ทุกเส้นต้อง login · actor = `req.user.employeeId` (แทน `actorId` ใน mock — **ห้ามรับ actorId จาก body**)
- ตรวจสิทธิ์และข้อมูลที่ server ซ้ำทุกข้อ (mock คืน `null` เมื่อผิด → backend ตอบ `400/403/404/409` + ข้อความไทย)
- งานที่แก้หลายตาราง (งาน + checklist + activity + notification) ทำใน `withTx` (`backend/db/pool.js`) และ insert `activities` ทุกครั้งแบบที่ mock เรียก `recordActivity()`
- ตอบกลับเป็น entity ตัวเต็มหลังแก้ (หน้าเว็บเอาไปแทนใน state ได้ทันที)
- แนะนำเส้นแบบ "action" สำหรับการเปลี่ยนสถานะ แทน `PATCH` ก้อนเดียวที่ส่ง `event.type` แบบ mock — ตรวจสิทธิ์ง่ายกว่า

ตัวย่อสิทธิ์: **O** = Project Owner (`managerId`) · **L** = Team Lead · **M** = สมาชิก (O/L/teamMemberIds) · **A** = ผู้รับผิดชอบงาน (assignee) · **C** = ผู้ร่วมงาน (collaborator) · **R** = ผู้ตรวจ (reviewer) · **AD** = ADMIN

### Projects
| MockDataContext | เส้นที่แนะนำ | สิทธิ์ / กฎหลัก |
|---|---|---|
| `setProjects` (เพิ่ม) | `POST /projects` | ผู้ใช้ที่ login · ไม่ระบุ `managerId` = ผู้สร้างเป็น O · `visibility` default `private` · รับ `plannedBudget` (บาท, ไม่บังคับ, ≥ 0 — คอลัมน์ `planned_budget` มีแล้ว) |
| `updateProject` | `PATCH /projects/:id` | O / L · `status: done` ได้เฉพาะเมื่อ `closure.status = closed` · โปรเจกต์ปิดแล้วเปลี่ยนสถานะไม่ได้ · **ส่ง `planning` / `in_progress` = "อัตโนมัติ"** → server คำนวณจากงานเอง (`on_hold` / `cancelled` เก็บตามที่ส่ง) · **แก้ชื่อ / คำอธิบาย / วันที่ไม่ reset การขอปิด** (reset เฉพาะเมื่องาน / สิ่งส่งมอบเปลี่ยน) |
| `updateProject` + `closure` | `POST /projects/:id/closure/submit` · `.../approve` · `.../return` `{ reason }` | **3 เส้น (เดิม 6 — ลดตาม UX-01/07):** `submit` = O เท่านั้น เมื่อทุกงาน `completed` + สิ่งส่งมอบเสร็จครบ → `pending_approval` (ตั้ง `ownerReviewedAt` / `deliverablesReviewedAt` / `submittedAt` พร้อมกัน) · `approve` = L เท่านั้น จาก `pending_approval` → `closed` + โปรเจกต์ `status: done` ทันที (ไม่มีขั้น close แยก) · `return` = L ต้องมีเหตุผล → `returned` (O ส่งใหม่ได้) · งาน/สิ่งส่งมอบเปลี่ยนระหว่างรออนุมัติ → กลับ `draft` (ดู `updateProject` / `resetClosureReview` ใน MockDataContext) |
| `setProjects` (ลบ) | `DELETE /projects/:id` | AD / O · ลบไม่ได้ถ้ายังมีงานหรือสิ่งส่งมอบ (Policy B ใน `Projects.js`) → 409 |
| `addProjectMember` | `POST /projects/:id/members` `{ employeeId, reason? }` | O / L · **`reason` ไม่บังคับ** (UX-06) · ซ้ำ / เป็น O-L อยู่แล้ว = 409 |
| `assignTeamLeader` | `PUT /projects/:id/team-lead` `{ employeeId, reason }` | O / L · ต้องเป็นสมาชิกโปรเจกต์อยู่แล้ว · สร้างโปรเจกต์ส่ง `teamLeadId` มากับ `POST /projects` ได้เลย |
| `setProjectMonthlyCost` | `PUT /projects/:id/costs/:month` `{ amount }` · `GET /projects/:id/costs` | O / L · `month` = `YYYY-MM` · เดือนเดิมส่งซ้ำ = แทนค่า (upsert ไม่บวก) · amount ≥ 0 · ตาราง `project_costs` · shape = `MockDataContext.projectCosts` |
| `removeProjectMember` | `DELETE /projects/:id/members/:employeeId` `{ replacementId, reason }` | O / L · นำ O/L ออกไม่ได้ · มีงานค้างต้องมีคนรับแทน · เป็นผู้ตรวจงานค้างอยู่ = 409 · โอนงาน + notification ให้ทั้งสองคน |

### Tasks
| MockDataContext | เส้นที่แนะนำ | สิทธิ์ / กฎหลัก |
|---|---|---|
| `createTask` | `POST /projects/:id/tasks` | actor เป็น M · assignee / reviewer / collaborators ต้องเป็น M · **assignee = reviewer ได้ (ตรวจเอง)** · สร้างได้แค่ `not_started` · `size` = `small | medium | large` (ไม่ส่ง = medium) · **หน้าเว็บเลิกส่งชั่วโมง** (`estimatedHours` / `plannedAllocations` เก่าคงไว้อ่านอย่างเดียว) · **สถานะโปรเจกต์อัตโนมัติ:** หลังสร้าง / เปลี่ยนสถานะ / ลบงาน ถ้าโปรเจกต์เป็น `planning` / `in_progress` → มีงานที่ไม่ใช่ `not_started` = `in_progress` ไม่งั้น `planning` + activity `project_status_changed` (`autoProjectStatus`) · **โปรเจกต์ `done` = เปิดใหม่อัตโนมัติ** → `status = in_progress`, `closure = { status: 'draft', reopenedAt, reopenedBy, lastClosedAt, lastClosedBy }` + activity `project_reopened` + แจ้งเตือน Owner / Lead (ขอปิดใหม่ตามขั้นตอนเดิม) |
| `updateTask` (`task_updated`) | `PATCH /tasks/:id` | O / L / A / C · แก้ไม่ได้ระหว่าง `pending_review` และหลัง `completed` (ต้อง `reopen-completed` ก่อน) · แก้ได้ที่ฟอร์ม "แก้ไขงาน" ที่เดียว (UX-09 ตัด panel แก้ซ้ำในหน้าทำงาน) |
| checklist (`checklist_*`) | `POST /tasks/:id/checklist` · `PATCH/DELETE /tasks/:id/checklist/:itemId` | M หรือผู้เกี่ยวข้องกับงาน · แก้/ลบได้เฉพาะเจ้าของรายการหรือ O · `ownerId` ที่ตั้งใหม่ต้องเป็นสมาชิกโปรเจกต์ (หรือผู้กระทำเอง) ไม่งั้น 400 · `dueDate` (`YYYY-MM-DD` / `null`, ผิดรูป = 400) รับไว้แต่หน้าเว็บไม่ส่ง — ไทม์ไลน์ใช้ `completedAt` · สร้างงานแล้วไม่ระบุ owner = ผู้รับผิดชอบหลัก · **ติ๊กข้อแรก → `not_started` เป็น `in_progress` อัตโนมัติ · เอาติ๊กออกหมด → กลับ `not_started`** |
| `task_started` / `_by_project_lead` | `POST /tasks/:id/start` | A / C หรือ O / L |
| `task_reopened` | `POST /tasks/:id/reopen` | A / O / L (`in_progress` → `not_started`) |
| `task_review_submitted` / `_by_project_lead` | `POST /tasks/:id/submit` | A / C หรือ O / L · เพิ่ม `reviewHistory { action: "submitted" }` · ล้าง `blocked` |
| `statusHistory` (ทุกเส้นที่เปลี่ยนสถานะ) | — | ทุกครั้งที่ `status` เปลี่ยน ต่อท้าย `{ status, at, by }` (สร้างงาน = `not_started`) — ใช้คำนวณระยะเวลาแต่ละสถานะ (`statusDurations` ใน `utils/executiveMetrics.js`) · คอลัมน์ `tasks.status_history` (JSON) |
| `task_review_approved` / `_by_project_lead` | `POST /tasks/:id/approve` | R หรือ O / L → `completed` |
| `task_changes_requested` | `POST /tasks/:id/request-changes` `{ reason }` | R · ต้องมีเหตุผล → `in_progress` |
| `task_review_withdrawn` | `POST /tasks/:id/withdraw` `{ reason }` | คนที่ส่งตรวจ / O / L · ต้องมีเหตุผล |
| `task_reopened_after_completion` | `POST /tasks/:id/reopen-completed` `{ reason }` | O / L เท่านั้น (รวม ADMIN / Management ในขอบเขต) · ต้องมีเหตุผล · `completed` → `in_progress` · progress = % เช็กลิสต์ (อย่างน้อย 1) · แจ้งเตือนผู้รับผิดชอบ · โปรเจกต์ `done` / `cancelled` = 409 · reset การขอปิดโปรเจกต์ |
| reassign (assignee เปลี่ยน) | `POST /tasks/:id/reassign` `{ assigneeId, reason }` | O / L · ต้องมีเหตุผล · โอน `plannedAllocations` · notification ให้คนเก่าและคนใหม่ |
| `task_completed_self_review` | `POST /tasks/:id/complete` | งานตรวจเอง (reviewer = assignee) เท่านั้น · A หรือ O / L · `in_progress` → `completed` ทันที (ไม่ผ่าน `pending_review`) · เพิ่ม `reviewHistory` submitted + approved |
| `task_blocked` / `task_unblocked` | `POST /tasks/:id/block` `{ reason? }` · `DELETE /tasks/:id/block` | A / C / O / L · งานรอตรวจ / เสร็จแล้วแจ้งไม่ได้ · เก็บ `blocked: { reason, by, at }` หรือ `null` · คอลัมน์ `tasks.blocked_reason / blocked_by / blocked_at` |
| `deleteTask` | `DELETE /tasks/:id` | O / L / ผู้สร้างงาน |

### อื่น ๆ
| MockDataContext | เส้นที่แนะนำ | หมายเหตุ |
|---|---|---|
| `createDeliverable` / `updateDeliverable` / `deleteDeliverable` | `POST /projects/:id/deliverables` · `PATCH/DELETE /deliverables/:id` | `relatedTaskId` ต้องเป็นงานในโปรเจกต์เดียวกัน · เปลี่ยนแล้ว reset การตรวจปิดโปรเจกต์ |
| `createLabel` / `updateLabel` / `deleteLabel` | `POST /labels` · `PATCH/DELETE /labels/:id` | ลบป้าย = ถอดออกจากทุกงาน (`task_labels` ON DELETE CASCADE ทำให้แล้ว) |
| `markNotificationsRead` | `POST /notifications/read-all` | ของตัวเองเท่านั้น |
| `addTaskWorkEntry` (`comments`) | `POST /tasks/:id/comments` `{ text }` · อ่านด้วย `GET` เส้นเดียวกัน | ผู้ที่เห็นโปรเจกต์ (ต้อง login) · ตาราง `task_comments` (`source` = user / git) · shape `{ id, taskId, projectId, actorId, text, source, timestamp }` = entry ใน `MockDataContext.taskWork` · **เลิกเก็บบันทึกชั่วโมง (time-logs) แล้ว** ไม่ต้องทำเส้นนี้ |

### ปฏิทินบริษัท ✅
| Method | Path | สิทธิ์ / หมายเหตุ |
|---|---|---|
| GET | `/company-holidays` | login · `[{ id, title, date, description, color, createdBy, createdAt, updatedAt }]` เรียงตามวัน |
| POST / PATCH `/:id` | `/company-holidays` | ADMIN · `{ title ≤200, date, description? ≤2000, color? #RRGGBB }` (PATCH ส่งครบทุก field) · วันเดียวกันชื่อซ้ำ = 409 |
| DELETE | `/company-holidays/:id` | ADMIN → `{ ok: true }` |
| GET | `/company-calendar?start=&end=` | login · proxy ปฏิทิน Minebea (array ดิบจากต้นทาง) · ต้นทางล่ม / ช้าเกิน 8 วินาที = 502 · เครื่อง server ต้องออกไปถึง `dmail2.minebea.co.th` |

ตัวเลขผู้บริหาร (สุขภาพโปรเจกต์ / งบใช้ไป / เวลาเฉลี่ยต่องาน / รายการรอตัดสินใจ) และ **Workload (แต้มตาม `size` ที่ยังเหลือ เทียบค่ากลางทีม — `utils/workload.js`)** **ไม่ต้องมีเส้นใหม่** — หน้าเว็บคำนวณจาก projects + tasks (`statusHistory`) + costs ด้วย `utils/executiveMetrics.js` (ถ้าข้อมูลเยอะค่อยย้ายสูตรไป `GET /reports/executive`)

`backend/middleware/notImplemented.js` ยังเก็บไว้ (`PENDING_PREFIXES = []`) — หมวดใหม่ที่ยังทำไม่เสร็จใส่ prefix ไว้ได้ จะตอบ 501 แทน 404

---

## 5. ข้อมูลทดสอบ (dev)

`npm run db:seed` คัดข้อมูลจาก `frontend/src/data/mockData.js` ลง DB (id / role / visibility / สังกัด เดียวกับ mock) · `npm run db:seed -- --org-only` = ใส่เฉพาะโครงองค์กรโดยไม่ลบข้อมูลเดิม (DB ทดลองใช้)
โปรเจกต์ 1 / 3 / 5 = public · 6 (Section Electrical dept-2) และ 7 (ไม่ติด Section — สมาชิกข้ามแผนก) = private

| ทดสอบเป็น | userid | เห็นโปรเจกต์ |
|---|---|---|
| guest | — | 1, 3, 5 |
| USER | `emp-001` / `emp-003` | 1, 3, 5 |
| MANAGEMENT เฉพาะ Section dept-2 | `emp-007` | 1, 3, 5, 6, 7 (7 เพราะมีคนใน dept-2 เป็นสมาชิก) |
| MANAGEMENT ทั้ง Division div-1 | `emp-005` | 1, 3, 5, 6, 7 |
| ADMIN | `emp-008` / `emp-009` | ทั้งหมด |

ทดสอบ API ทั้งระบบ: `SEED_PASSWORD=… npm run db:seed -- --yes && SEED_PASSWORD=… npm run smoke` (server ต้องรันอยู่ · `SMOKE_API` เปลี่ยน URL ได้)

---

## 6. Integrations

| สถานะ | Method | Path | หมายเหตุ |
|---|---|---|---|
| ✅ | POST | `/integrations/git/webhook` | ไม่ใช้ login — ตรวจลายเซ็นด้วย `GIT_WEBHOOK_SECRET` (GitHub / Gitea HMAC, GitLab token) · push ที่ข้อความมี `#T-12` / `task-12` → ความคิดเห็น `source: git` + activity `task_commit_linked` ในงานนั้น (เฉพาะงานในโปรเจกต์ที่ผูก repo) · commit ซ้ำไม่บันทึกซ้ำ · คู่มือ `docs/integrations/git-webhook.md` |
| ✅ | GET | `/integrations/projects/:id/repos` | repo ที่ผูกกับโปรเจกต์ (ผูกด้วย `npm run repo:link`) |
| ✅ | — | MCP (อ่านอย่างเดียว) | `mcp/server.js` เรียก API ด้วย token `pmt_…` — tool: `list_projects`, `get_project`, `list_tasks`, `workload_summary` · คู่มือ `mcp/README.md` |
| ⏳ | — | CVAT | แผนเป็นขั้นตอนใน `docs/integrations/cvat.md` (ยังไม่ทำโค้ด) |

---

## 7. Telegram ✅ (โหมด api เท่านั้น)

ไม่ได้ตั้ง `TELEGRAM_TOKEN_ENCRYPTION_KEY` = ทุกเส้นตอบ **503** · token ของ Bot ไม่ถูกส่งกลับในทุกเส้น · API แค่เข้าคิว ส่งจริงโดย `backend/worker.js`

| Method | Path | สิทธิ์ / หมายเหตุ |
|---|---|---|
| GET / POST / PUT / DELETE | `/telegram/bot` | login · Bot ส่วนตัวของตัวเอง |
| GET / POST / DELETE | `/telegram/link` | login · สถานะ / เริ่มเชื่อม (ได้ deep link `/start`) / ยกเลิก |
| GET / PUT | `/telegram/preferences` | login · เปิดปิดรายเหตุการณ์ |
| POST | `/telegram/test-message` | login · ส่งข้อความจริงถึงตัวเอง |
| GET | `/telegram/deliveries` | login · ประวัติของตัวเอง |
| GET / POST / PUT / DELETE | `/telegram/central-bot` | ADMIN · Bot กลาง |
| GET / POST / PUT `/:id` / DELETE `/:id` | `/telegram/central-destinations` | ADMIN · Topic ปลายทาง · `POST /discover` ค้นจากข้อความล่าสุด · `POST /:id/test-message` ส่งจริง |
| GET / PUT `/:eventType` | `/telegram/central-routes` | ADMIN · เหตุการณ์ → Topic |
| GET | `/telegram/central-deliveries` · `/:id` · `/ambiguous` · `/:id/reconciliation` | ADMIN |
| POST | `/telegram/central-deliveries/:id/reconcile` | ADMIN · ตัดสินรายการที่ไม่รู้ผลการส่ง |

เหตุการณ์: `PROJECT_CREATED` (Bot กลางเท่านั้น) · `TASK_ASSIGNED` · `TASK_SUBMITTED_FOR_REVIEW` · `TASK_APPROVED` · `TASK_REVISION_REQUESTED` · `TASK_REASSIGNED` — Bot ส่วนตัวส่งถึงคนเดียวกับที่ได้แจ้งเตือนในเว็บ
