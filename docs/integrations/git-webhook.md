# เชื่อม Git → งานในระบบ (webhook)

พิมพ์เลขงานในข้อความ commit แล้ว push ขึ้น repo ระบบจะบันทึก commit นั้นเป็นความคิดเห็นในงานให้เอง (ป้ายผู้เขียน "Git") และเพิ่มประวัติ `task_commit_linked` ในโปรเจกต์ ทีมไม่ต้องมาพิมพ์อัปเดตซ้ำ

> ขั้นนี้เป็นโครงที่ใช้งานได้แล้ว ยังไม่ได้เลือกว่าจะใช้ GitHub, GitLab หรือ Gitea จึงรองรับทั้งสามเจ้า และ **ยังไม่เปลี่ยนสถานะงานจาก commit** ให้คนในทีมเป็นคนกดเอง

## เขียนข้อความ commit ยังไง

| ข้อความ | งานที่ผูก |
|---|---|
| `fix หน้ารายงาน #T-12` | งาน 12 |
| `task-12 เพิ่มกราฟ` · `Task #12` · `task 12` | งาน 12 |
| `แก้ #T-12 และ #T-15` | งาน 12 และ 15 (ไม่เกิน 10 งานต่อ commit) |

เลขงานดูได้จาก URL ของงาน หรือจากเส้น API `GET /tasks`

ระบบจะบันทึกให้ก็ต่อเมื่อครบทุกข้อนี้

- repo ถูกผูกกับโปรเจกต์ไว้แล้ว
- งานนั้นอยู่ในโปรเจกต์ที่ผูก repo (กันไม่ให้ repo หนึ่งไปเขียนใส่งานของโปรเจกต์อื่น)
- commit นั้นยังไม่เคยถูกบันทึก (push ซ้ำ หรือ push หลาย branch จะไม่ได้ความคิดเห็นซ้ำ)

## ตั้งค่า (ทำครั้งเดียว)

1. **ตั้งความลับบน server**: เพิ่ม `GIT_WEBHOOK_SECRET=<สุ่มยาว ๆ>` ใน `backend/.env` แล้ว restart backend
   - ถ้าไม่ตั้ง เส้น webhook จะตอบ 503 "ยังไม่ได้ตั้งค่า"
   - ⚠️ ยังไม่ได้เพิ่มบรรทัดนี้ใน `backend/.env.example` เพราะต้องให้ Korn อนุมัติการแก้ไฟล์ config ก่อน
2. **ผูก repo กับโปรเจกต์** (รันบนเครื่อง server ในโฟลเดอร์ `backend`)
   ```bash
   npm run repo:link -- 3 github kornt-alt/line-dashboard     # โปรเจกต์ 3 ↔ repo นี้
   npm run repo:list
   npm run repo:unlink -- 3 github kornt-alt/line-dashboard
   ```
   ชื่อ repo ใช้รูปแบบ `owner/repo` และไม่สนตัวพิมพ์เล็ก-ใหญ่ repo หนึ่งผูกได้โปรเจกต์เดียว
3. **สร้าง webhook ฝั่ง git**

   | เจ้า | Payload URL | Content type | ความลับ | Event |
   |---|---|---|---|---|
   | GitHub | `https://<server>/PROJECT-MANAGEMENT/api/integrations/git/webhook` | `application/json` | Secret = ค่าเดียวกับ `GIT_WEBHOOK_SECRET` | Just the push event |
   | GitLab | URL เดียวกัน | — | Secret token = ค่าเดียวกัน | Push events |
   | Gitea | URL เดียวกัน | `application/json` | Secret = ค่าเดียวกัน | Push |

   - เครื่อง git ต้องเรียก URL นี้ถึงได้ ถ้า server อยู่ใน LAN แต่ใช้ github.com จะยิงเข้าไม่ถึง ต้องใช้ git ภายในองค์กร (GitLab หรือ Gitea) หรือเปิดช่องทางเข้า
   - ระบบอื่นที่เซ็นแบบ GitHub ส่ง header `X-Signature-256: sha256=<hmac>` มาแทนได้ (provider = generic)

## ทดสอบ

- ตอนกด Save webhook ฝั่ง GitHub จะยิง `ping` มาก่อน ระบบตอบ `{ ok: true, ignored: "ping" }`
- push commit ที่มี `#T-<เลขงาน>` แล้วเปิดงานนั้นในหน้าเว็บ จะเห็นความคิดเห็นจาก "Git" พร้อมลิงก์ commit
- ระบบตอบกลับ webhook ตามกรณีนี้
  - `202 { linked: 0 }` = repo ยังไม่ได้ผูก
  - `401` = ความลับไม่ตรง
  - `{ linked: n }` = บันทึกได้ n รายการ

## ขั้นต่อไป (ยังไม่ทำ รอตกลง)

1. **เลือก git host**: เช็กว่าเครื่อง git ยิงมาถึง server ได้ไหม
2. **ปุ่มผูก repo ในหน้าโปรเจกต์** แทนการรันสคริปต์ ให้ Owner ผูกเอง (ใช้ตาราง `project_repos` เดิม)
3. **Merge request / pull request** ที่ merge แล้ว ให้ส่งงานเข้าตรวจ (`submit`) อัตโนมัติ ต้องตกลงก่อนว่าใครเป็นผู้กระทำ
   - ทางที่เสนอ: map ชื่อผู้ใช้ git เป็นรหัสพนักงานก่อน แล้วใช้กฎสิทธิ์เดิมของคนนั้น
4. **แสดงรายการ commit** ของงานเป็นแท็บแยก (ข้อมูลอยู่ใน `git_commit_links` แล้ว)
