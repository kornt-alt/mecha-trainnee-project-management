// frontend/src/App.js — รวม route ของทุกหน้า
//
// เพิ่มหน้าใหม่: สร้าง components/<Page>.js → เพิ่ม <Route> ข้างล่าง → เพิ่มเมนูใน components/nav.js
import { useEffect, useLayoutEffect, useState } from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import Layout from './components/Layout';
import Home from './components/Home';
import About from './components/About';
import Projects from './components/Projects';
import ProjectDetail from './components/project-detail/ProjectDetail';
import Tasks from './components/Tasks';
import Reports from './components/Reports';
import Workload from './components/Workload';
import Boards from './components/boards/BoardsOverview';
import BoardCanvasPage from './components/boards/BoardCanvasPage';
import Settings from './components/Settings';
import NotFound from './components/NotFound';
import NotificationCenter from './components/notifications/NotificationCenter';
import NotificationDetail from './components/notifications/NotificationDetail';
import TelegramNotificationSettings from './components/notifications/TelegramNotificationSettings';
import SecurityIncidents from './components/notifications/SecurityIncidents';
import SecurityIncidentDetail from './components/notifications/SecurityIncidentDetail';
import AuditLog from './components/notifications/AuditLog';
import ExportHistory from './components/notifications/ExportHistory';
import ExportDetail from './components/notifications/ExportDetail';
import UserManagement from './components/admin/UserManagement';
import OrgManagement from './components/admin/OrgManagement';
import CentralTelegramBotSettings from './components/admin/CentralTelegramBotSettings';
import RequireAdmin from './components/admin/RequireAdmin';
import { APP_BASE } from './utils/config';
import { MockDataProvider, useMockData } from './context/MockDataContext';
import { NotificationCenterProvider } from './context/NotificationCenterContext';
import LoginModal from './components/auth/LoginModal';
import { continueAsGuest, setLoginSession, clearLoginSession, useLoginSession, getRememberedSession, clearRememberedSession } from './utils/session';
import { AUTH_EXPIRED_EVENT } from './utils/api';
import { isApiMode } from './utils/dataSource';

// ⚠️ ไม่ import CSS ที่นี่ — ทั้งแอป import ที่ src/index.js ที่เดียวเพื่อคุมลำดับ

function RoutedApplication() {
  const session = useLoginSession();
  const { setActorId, employees } = useMockData();
  // เด้งครั้งเดียวต่อ session — login แล้ว หรือกดปิด (ผู้เยี่ยมชม) จะไม่เด้งอีกจนกว่าจะออกจากระบบ (utils/session.js)
  // แสดงได้ทุกหน้า รวมหน้าโปรเจกต์ (ลิงก์ตรงยังดูได้ — กดปิดเป็นผู้เยี่ยมชม) · ออกจากระบบแล้วเด้งทับหน้าเดิม = ใช้เปลี่ยนผู้ใช้

  // อ่านเซสชันจำอุปกรณ์จาก localStorage แบบ synchronous ระหว่าง render
  // เพื่อตัดสินใจแสดง LoginModal หรือไม่ ก่อนเบราว์เซอร์จะวาดหน้า (กันแวบขึ้นแล้วหาย)
  const remembered = !session ? getRememberedSession() : null;
  const rememberedEmployee = remembered
    ? employees.find((employee) => String(employee.id) === String(remembered.employeeId))
    : null;
  // รับเฉพาะพนักงานที่มีอยู่จริงและยังไม่ปิดบัญชี (isActive ไม่ระบุ = ถือว่ายังใช้งานได้ ตามกฎเดิม)
  // โหมด api: รายชื่อยังไม่โหลดตอนเปิดแอป — เชื่อ token ที่ยังไม่หมดอายุ (server ตรวจบัญชีปิดเองทุกคำขอ)
  const rememberedValid = isApiMode
    ? Boolean(remembered?.token)
    : Boolean(remembered) && Boolean(rememberedEmployee) && rememberedEmployee.isActive !== false;
  const showLogin = !session && !rememberedValid;

  const [backgroundState, setBackgroundState] = useState('obscured');
  const isObscured = showLogin && backgroundState === 'obscured';
  const isRevealed = showLogin && backgroundState === 'revealed';
  const backgroundClassName = [
    'login-app-background',
    isObscured && 'is-obscured',
    isRevealed && 'is-revealed',
  ].filter(Boolean).join(' ');

  useLayoutEffect(() => {
    setBackgroundState(showLogin ? 'obscured' : 'clear');
  }, [showLogin]);

  // LayoutEffect รันก่อนเบราว์เซอร์วาดหน้า — ซิงก์ actorId กับเซสชันจำอุปกรณ์
  // ถ้าจำอุปกรณ์ไม่ถูกต้อง (พนักงานหาย / ปิดบัญชี / หมดอายุ) → ล้างเซสชันจำอุปกรณ์
  // clearRememberedSession เป็นค่าคงที่ระดับโมดูล ไม่เปลี่ยนตลอดอายุแอป — ใส่ใน deps แล้ว ESLint
  // (react-hooks/exhaustive-deps) ถือเป็น outer scope value และ strict build ล้ม จึงไม่ใส่ by design
  useLayoutEffect(() => {
    if (session?.employeeId) return; // login ผ่าน sessionStorage อยู่แล้ว
    if (!rememberedValid) {
      clearRememberedSession();
      return;
    }
    setActorId(remembered.employeeId);
  }, [session, rememberedValid, remembered?.employeeId, employees, setActorId]);

  // Effect รันหลังวาดหน้า — ซิงก์ sessionStorage ให้ useLoginSession (รวมถึงใน MockDataContext)
  // เพื่อให้ viewerId / สิทธิ์การเห็นข้อมูลคำนวณได้ถูกต้องหลัง listeners ของ session ผูกแล้ว
  // setLoginSession ก็เป็นค่าคงที่ระดับโมดูลเช่นกัน — เหตุผลเดียวกับ effect ข้างบน
  useEffect(() => {
    if (session?.employeeId) return; // sessionStorage ล็อกอินอยู่แล้ว
    if (!rememberedValid) return;
    setLoginSession(remembered.employeeId, remembered.token);
  }, [session, rememberedValid, remembered?.employeeId, remembered?.token]);

  // token หมดอายุ / บัญชีถูกปิดระหว่างใช้งาน (utils/api.js) → ล้าง session แล้วหน้าต่าง login เด้งทับหน้าเดิม
  useEffect(() => {
    const expire = () => { clearRememberedSession(); clearLoginSession(); };
    window.addEventListener(AUTH_EXPIRED_EVENT, expire);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, expire);
  }, []);

  const handleLoggedIn = (employee) => {
    setActorId(employee.id);
    setLoginSession(employee.id);
  };

  return (
    <>
      <div
        className={backgroundClassName}
        aria-hidden={isObscured ? 'true' : undefined}
        inert={isObscured}
      >
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Home />} />
            <Route path="projects" element={<Projects />} />
            <Route path="tasks" element={<Tasks />} />
            <Route path="workload" element={<Workload />} />
            <Route path="boards" element={<Boards />} />
            <Route path="boards/:boardId" element={<BoardCanvasPage />} />
            <Route path="reports" element={<Reports />} />
            <Route path="notifications" element={<NotificationCenter />} />
            <Route path="notifications/:notificationId" element={<NotificationDetail />} />
            {/* หน้าผู้ดูแลระบบ — ไม่ใช่ ADMIN เห็นข้อความแทน (เมนูก็ซ่อนใน Layout) */}
            <Route path="admin/users" element={<RequireAdmin><UserManagement /></RequireAdmin>} />
            <Route path="admin/org" element={<RequireAdmin><OrgManagement /></RequireAdmin>} />
            <Route path="audit-log" element={<RequireAdmin><AuditLog /></RequireAdmin>} />
            {/* Telegram ต้องมี backend จริง (เก็บ token / ส่งข้อความ) — โหมด mock ไม่มี route · เมนูซ่อนด้วย apiOnly ใน nav.js */}
            {isApiMode && (
              <>
                <Route path="notifications/telegram" element={<TelegramNotificationSettings />} />
                <Route path="admin/telegram" element={<RequireAdmin><CentralTelegramBotSettings /></RequireAdmin>} />
              </>
            )}
            {/* ข้อมูลตัวอย่างล้วน (ยังไม่มีระบบจริง) — โหมด api ไม่มี route (ตกไปหน้า 404) · เมนูซ่อนด้วย mockOnly ใน nav.js */}
            {!isApiMode && (
              <>
                <Route path="security/incidents" element={<RequireAdmin><SecurityIncidents /></RequireAdmin>} />
                <Route path="security/incidents/:incidentId" element={<RequireAdmin><SecurityIncidentDetail /></RequireAdmin>} />
                <Route path="exports" element={<RequireAdmin><ExportHistory /></RequireAdmin>} />
                <Route path="exports/:exportId" element={<RequireAdmin><ExportDetail /></RequireAdmin>} />
              </>
            )}
            <Route path="settings" element={<Settings />} />
            <Route path="about" element={<About />} />
            {/* Project Workspace อยู่ใน Layout ด้วย — เดิมอยู่นอก ทำให้ sidebar / Header / กระดิ่งหายเวลาเข้าโปรเจกต์ */}
            <Route path="projects/:projectId" element={<ProjectDetail />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </div>
      {showLogin && <LoginModal onBackgroundChange={setBackgroundState} onLoggedIn={handleLoggedIn} onDismiss={continueAsGuest} />}
    </>
  );
}

export default function App() {
  return (
    <Router basename={APP_BASE}>
      <NotificationCenterProvider>
        <MockDataProvider>
          <RoutedApplication />
        </MockDataProvider>
      </NotificationCenterProvider>
    </Router>
  );
}
