// frontend/src/components/nav.js — รายการเมนูใน sidebar (เพิ่มหน้าใหม่ให้เพิ่มที่นี่ + <Route> ใน App.js)
// to = path ใต้ APP_BASE (ไม่ต้องใส่ /PROJECT-MANAGEMENT — Router basename ต่อให้)

// เมนูหลักของผู้ใช้ทุกคน (งานติดตามโปรเจกต์)
export const NAV = [
  { to: '/', label: 'หน้าหลัก', icon: 'House', end: true },
  { to: '/projects', label: 'โปรเจกต์', icon: 'Folder' },
  { to: '/tasks', label: 'ตารางงาน', icon: 'ClipboardList' },
  { to: '/workload', label: 'Workload', icon: 'Users' },
  { to: '/boards', label: 'บอร์ด', icon: 'LayoutDashboard' },
  { to: '/reports', label: 'รายงาน', icon: 'ChartNoAxesColumn' },
  { to: '/notifications', label: 'การแจ้งเตือน', icon: 'Bell' },
  { to: '/settings', label: 'ตั้งค่า', icon: 'Settings' },
];

// เมนูผู้ดูแลระบบ — เรื่องความปลอดภัย / log / การส่งออก ไม่เกี่ยวกับงานประจำวันของผู้ใช้ทั่วไป
// แสดงเฉพาะ role ADMIN (Layout.js ใช้ useMockData().access.isAdmin) · หน้าเหล่านี้ห่อด้วย admin/RequireAdmin.js ใน App.js
// mockOnly = หน้าที่ยังเป็นข้อมูลตัวอย่างล้วน (ไม่มีระบบจริงรองรับ) — ซ่อนในโหมด api ทั้งเมนูและ route (App.js)
// apiOnly = หน้าที่ต้องมี backend จริง — ซ่อนในโหมด mock ทั้งเมนูและ route
export const ADMIN_NAV = [
  { to: '/admin/users', label: 'จัดการผู้ใช้', icon: 'Users' },
  { to: '/admin/org', label: 'โครงองค์กร', icon: 'FolderKanban' },
  { to: '/admin/telegram', label: 'Telegram Bot กลาง', icon: 'Bell', apiOnly: true },
  { to: '/security/incidents', label: 'เหตุการณ์ความปลอดภัย', icon: 'CircleAlert', mockOnly: true },
  { to: '/audit-log', label: 'บันทึกการตรวจสอบ', icon: 'Activity' },
  { to: '/exports', label: 'ประวัติการส่งออก', icon: 'FileText', mockOnly: true },
];
