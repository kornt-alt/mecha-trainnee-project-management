# MCP server: MECHA Project Management (อ่านอย่างเดียว)

ให้ Claude (Claude Code / Claude Desktop) ถามข้อมูลจากระบบจริงได้ เช่น
- "โปรเจกต์ไหนเลยกำหนดบ้าง"
- "งานของ emp-003 เหลืออะไร"
- "ใครงานล้นมือ"

สิทธิ์เท่ากับเจ้าของ token ทุกข้อ (กฎ visibility เดิม) และ**แก้ข้อมูลไม่ได้** เพราะ token แบบ `pmt_…` อ่านอย่างเดียว ถ้าเรียกเส้นเขียน server จะตอบ 403

- ไม่มี dependency: เขียน JSON-RPC 2.0 ผ่าน stdio เอง (Node 18+) ใช้บนเครื่องที่ไม่มีเน็ตได้
- ถ้าจะเปลี่ยนไปใช้ `@modelcontextprotocol/sdk` ต้องขอ Korn ก่อน แก้แค่ `server.js` ไฟล์เดียว

## 1. สร้าง token (บนเครื่อง server ในโฟลเดอร์ `backend`)

```bash
npm run token:create -- emp-008 "Claude ของ Korn"   # พิมพ์ pmt_… ครั้งเดียว — เก็บไว้ให้ดี
npm run token:list
npm run token:revoke -- <id>                         # เลิกใช้
```

## 2. ตั้งค่าใน Claude Code

```bash
claude mcp add mecha-pm --env PM_API_BASE=http://<server>/PROJECT-MANAGEMENT/api --env PM_TOKEN=pmt_xxx -- node D:/SCRIPT/WEB/TRAINEE/PROJECT_MANAGEMENT/mcp/server.js
```

หรือ Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "mecha-pm": {
      "command": "node",
      "args": ["D:/SCRIPT/WEB/TRAINEE/PROJECT_MANAGEMENT/mcp/server.js"],
      "env": { "PM_API_BASE": "http://<server>/PROJECT-MANAGEMENT/api", "PM_TOKEN": "pmt_xxx" }
    }
  }
}
```

⚠️ token อยู่ใน config ของเครื่องนั้น จึงต้องเก็บแบบเดียวกับรหัสผ่าน ถ้าหลุดให้ `token:revoke` ทันที

## Tools

| tool | ทำอะไร | API ที่เรียก |
|---|---|---|
| `list_projects` `{ status? }` | รายการโปรเจกต์พร้อมความคืบหน้า กำหนดส่ง และงานค้าง | `GET /projects` |
| `get_project` `{ projectId }` | โปรเจกต์ 1 อัน + งานทั้งหมด (สรุป) + สิ่งที่ส่งมอบ | `GET /projects/:id`, `/tasks`, `/deliverables` |
| `list_tasks` `{ projectId?, assigneeId?, status?, overdue? }` | ค้นงาน | `GET /tasks?…` |
| `workload_summary` | แต้มภาระงานคงเหลือต่อคน เทียบค่ากลาง | `GET /tasks` + `GET /employees` |

สูตร Workload ใน `lib/workload.js` ย่อมาจาก `frontend/src/utils/workload.js` ถ้าแก้เกณฑ์ฝั่งหน้าเว็บ ต้องแก้ที่นี่ด้วย

## ทดสอบเร็ว

```bash
echo '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | PM_API_BASE=http://localhost:3011/PROJECT-MANAGEMENT/api PM_TOKEN=pmt_xxx node mcp/server.js
```

## ขั้นต่อไป (ยังไม่ทำ)

- tool เขียน เช่น เพิ่มความคิดเห็น หรือเปลี่ยนสถานะ: ต้องเพิ่ม scope `write` ให้ token (ตาราง `api_tokens.scope`) และตกลงกันก่อนว่าอนุญาตอะไร
- tool อ่านประวัติ (`GET /activities`) และ commit ที่ผูกกับงาน
