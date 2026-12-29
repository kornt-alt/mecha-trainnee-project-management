# แผนเชื่อม CVAT (ยังไม่ทำโค้ด แบ่งเป็นขั้น)

**เป้าหมาย:** โปรเจกต์ที่มีงาน annotate ภาพ/วิดีโอใน CVAT ให้เห็นความคืบหน้าของงาน label ในระบบนี้ โดยไม่ต้องมีคนคอยกรอก จะเริ่มจากอ่านอย่างเดียวก่อน และไม่สร้างหรือแก้อะไรใน CVAT

> ก่อนเริ่ม ต้องเช็ก CVAT ที่ติดตั้งจริงก่อน: ตรวจรุ่น (`GET /api/server/about`) ว่ารองรับ API v2 กับ webhook ไหม, เครื่อง server ของระบบนี้เรียก CVAT ถึงไหม และใช้ HTTPS กับ cert ภายในหรือเปล่า (บทเรียนเดียวกับ SAP Hana: เครื่องที่จะรัน proxy ต้องไปถึงปลายทางจริง)

## ขั้น 1 — ผูกงาน CVAT กับโปรเจกต์ / งาน (ข้อมูลอย่างเดียว)
- เพิ่มตาราง `cvat_links` (ALTER/CREATE ต่อท้าย `schema.sql`):

  | คอลัมน์ | ความหมาย |
  |---|---|
  | `project_id` | โปรเจกต์ในระบบนี้ |
  | `task_id` (NULL ได้) | งานในระบบนี้ |
  | `cvat_project_id` / `cvat_task_id` | id ฝั่ง CVAT |
  | `last_synced_at` | เวลาที่ดึงข้อมูลครั้งล่าสุด |
  | `snapshot` (JSON) | ผลที่ดึงมาครั้งล่าสุด |

- ผูกด้วยสคริปต์ก่อน (`npm run cvat:link -- <projectId> <cvatTaskId> [taskId]`) แบบเดียวกับ `repo:link`
- ⚠️ token ของ CVAT เก็บใน `backend/.env` (`CVAT_BASE_URL`, `CVAT_TOKEN`) เท่านั้น ห้ามเก็บใน DB หรือฝั่งหน้าเว็บ เพราะเป็นบัญชี service ที่เห็นทุกงาน

## ขั้น 2 — ดึงความคืบหน้าเป็นรอบ (polling)
- `services/cvat.js` (pure: แปลง response) + `scripts/cvatSync.js` (เรียก API แล้วบันทึก snapshot) รันด้วย pm2 cron หรือ Task Scheduler ทุก 15 นาที
- API v2 ที่ต้องใช้: `GET /api/tasks/{id}` (ขนาด, สถานะ) และ `GET /api/jobs?task_id={id}` (job แต่ละอัน: `state` new/in progress/completed/rejected, `stage` annotation/validation/acceptance, ผู้รับผิดชอบ)
- สรุปความคืบหน้า = job ที่ `stage=acceptance` และ `state=completed` ÷ job ทั้งหมด เก็บใน snapshot
- ข้อมูลไม่ครบหรือรูปแบบแปลก ให้ normalize ที่จุดเดียวแบบเดียวกับ IPBASS ใส่ค่า default ทุก field และ error ห้ามทำให้ sync ทั้งรอบล้ม

## ขั้น 3 — แสดงผลในหน้าเว็บ
- เพิ่มส่วน "CVAT" ในการ์ดงาน / ภาพรวมโปรเจกต์: แถบความคืบหน้า + จำนวน job ตาม stage + ลิงก์ไปเปิดใน CVAT
- เส้นใหม่ `GET /projects/:id/cvat` ผ่าน `mustSee` (กฎ visibility เดิม) ส่ง snapshot ล่าสุด
- **ไม่ผูกกับสถานะงานอัตโนมัติ** ให้คนตัดสินเองว่างานเสร็จหรือยัง

## ขั้น 4 — webhook (เมื่อ CVAT รุ่นที่ใช้รองรับ)
- CVAT ส่ง webhook พร้อม header `X-Signature-256: sha256=<hmac>` จึงใช้ `services/gitWebhook.js verify('generic', …)` ซ้ำได้
- event `update:job` และ `update:task` ให้ดึง snapshot ของงานนั้นทันทีแทนการรอรอบ polling (polling ยังเก็บไว้เป็นตัวสำรอง)

## ขั้น 5 — map ผู้ใช้ CVAT ↔ พนักงาน
- ตาราง `external_accounts (userid, provider, external_username)` ใช้ร่วมกับ git (ผู้กระทำจาก commit / merge)
- เมื่อ map แล้ว จะแสดงว่า job ไหนเป็นของใคร และนับเข้า Workload ได้ (ต้องตกลงแต้มก่อน เช่น 1 job ≈ งานขนาดเล็ก)

## ขั้น 6 — ขยายผล (เลือกทำ)
- สร้าง task ใน CVAT จากงานในระบบนี้ (ต้องมีสิทธิ์เขียนใน CVAT) แล้วผูกให้อัตโนมัติ
- รายงาน throughput การ label ต่อสัปดาห์ในหน้ารายงาน

## ความเสี่ยง / สิ่งที่ต้องตกลง
- token ของ CVAT เห็นทุกงาน จึงต้องจำกัดว่าใครผูกงานได้บ้าง (Owner / ADMIN)
- CVAT ที่มี job จำนวนมากต้องแบ่งหน้า (`page_size`) และ sync เฉพาะงานที่ผูกไว้
- ถ้า CVAT อยู่คนละ network กับ server ต้องให้ทีม system เปิดเส้นทางก่อน ทำ proxy ในโค้ดแทนไม่ได้
