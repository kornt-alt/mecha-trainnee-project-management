// Personal settings page for employee-scoped presentation preferences.
import { useEffect, useState } from 'react';
import { Card, Form, Badge } from 'react-bootstrap';
import { hasAuthenticatedEmployee, useLoginSession } from '../utils/session';
import { DATE_FORMATS, useEmployeeDateFormat } from '../utils/datePreferences';
import { THEMES, useEmployeeTheme } from '../utils/themePreferences';
import { PROJECT_VIEW_DEFAULTS, TASK_VIEW_DEFAULTS, useBrowserViewPreferences } from '../utils/browserViewPreferences';
import { Bell, CalendarDays, LayoutDashboard, Sliders, Sparkles } from './common/Icons';
import './settings.css';

const SETTINGS_SECTIONS = [
  { id: 'general', label: 'ทั่วไป', icon: Sliders, available: true },
  { id: 'appearance', label: 'รูปลักษณ์', icon: Sparkles, available: true },
  { id: 'notifications', label: 'การแจ้งเตือน', icon: Bell },
  { id: 'workspace-preferences', label: 'ค่าเริ่มต้นมุมมอง', icon: LayoutDashboard, available: true },
];

function ComingSoonCard({ id, title, description, icon: Icon, preview }) {
  return <Card id={id} className="settings-preview-card h-100">
    <Card.Body>
      <div className="settings-preview-heading">
        <span className="settings-icon-tile"><Icon size={18} aria-hidden="true" /></span>
        <Badge bg="light" text="secondary" className="settings-coming-soon">เร็ว ๆ นี้</Badge>
      </div>
      <h3 className="settings-card-title">{title}</h3>
      <p className="settings-card-description">{description}</p>
      <div className="settings-preview-sample" aria-hidden="true">{preview}</div>
    </Card.Body>
  </Card>;
}

export default function Settings() {
  const session = useLoginSession();
  const [dateFormat, setDateFormat] = useEmployeeDateFormat();
  const [theme, setTheme] = useEmployeeTheme();
  const [viewPreferences, setViewPreference] = useBrowserViewPreferences();
  const [activeSection, setActiveSection] = useState('general');

  useEffect(() => {
    const updateActiveSection = () => {
      const id = window.location.hash.replace(/^#settings-/, '');
      setActiveSection(SETTINGS_SECTIONS.some((section) => section.id === id) ? id : 'general');
    };
    updateActiveSection();
    window.addEventListener('hashchange', updateActiveSection);
    return () => window.removeEventListener('hashchange', updateActiveSection);
  }, []);

  if (!hasAuthenticatedEmployee(session)) {
    return <section className="settings-page" aria-labelledby="settings-title">
      <h1 id="settings-title" className="settings-page-title">การตั้งค่าส่วนบุคคล</h1>
      <p className="text-muted mb-0">กรุณาเข้าสู่ระบบเพื่อดูและบันทึกการตั้งค่าส่วนบุคคล</p>
    </section>;
  }

  return <main className="settings-page" aria-labelledby="settings-title">
    <header className="settings-page-header">
      <div>
        <p className="settings-eyebrow">บัญชีของฉัน</p>
        <h1 id="settings-title" className="settings-page-title">การตั้งค่าส่วนบุคคล</h1>
        <p className="settings-page-description">จัดการการตั้งค่าการแสดงผลสำหรับบัญชีของคุณ</p>
      </div>
    </header>

    <nav className="settings-section-nav" aria-label="ส่วนต่าง ๆ ของการตั้งค่า">
      {SETTINGS_SECTIONS.map(({ id, label, icon: Icon, available }) => (
        <a key={id} href={`#settings-${id}`} className={`settings-section-link${activeSection === id ? ' is-active' : ''}`} aria-current={activeSection === id ? 'location' : undefined}>
          <Icon size={16} aria-hidden="true" /><span>{label}</span>{!available && <span className="settings-nav-soon">เร็ว ๆ นี้</span>}
        </a>
      ))}
    </nav>

    <section id="settings-general" className="settings-section" aria-labelledby="settings-general-title">
      <div className="settings-section-heading">
        <div><h2 id="settings-general-title">ทั่วไป</h2><p>กำหนดรูปแบบข้อมูลที่แสดงในบัญชีของคุณ</p></div>
      </div>
      <Card className="settings-card">
        <Card.Body>
          <div className="settings-card-heading">
            <span className="settings-icon-tile"><CalendarDays size={19} aria-hidden="true" /></span>
            <div><h3 className="settings-card-title">รูปแบบวันที่</h3><p className="settings-card-description">เลือกรูปแบบวันที่ที่ใช้แสดงในหน้ารายการและรายละเอียดที่รองรับ</p></div>
          </div>
          <div className="settings-preference-block">
            <div className="settings-preference-label"><div><h4 id="date-format-label">รูปแบบวันที่</h4><p id="date-format-description">เลือกรูปแบบวันที่ที่ต้องการใช้</p></div></div>
            <div className="settings-date-options" role="radiogroup" aria-labelledby="date-format-label" aria-describedby="date-format-description">
              <Form.Check type="radio" id="date-format-thai" name="date-format" value={DATE_FORMATS.THAI_ABBREVIATED} checked={dateFormat === DATE_FORMATS.THAI_ABBREVIATED} onChange={() => setDateFormat(DATE_FORMATS.THAI_ABBREVIATED)} className={`settings-date-option${dateFormat === DATE_FORMATS.THAI_ABBREVIATED ? ' is-selected' : ''}`} label={<><span className="settings-option-label">วันที่แบบไทย</span><span className="settings-option-example">14 ธ.ค. 2569</span></>} />
              <Form.Check type="radio" id="date-format-numeric" name="date-format" value={DATE_FORMATS.NUMERIC} checked={dateFormat === DATE_FORMATS.NUMERIC} onChange={() => setDateFormat(DATE_FORMATS.NUMERIC)} className={`settings-date-option${dateFormat === DATE_FORMATS.NUMERIC ? ' is-selected' : ''}`} label={<><span className="settings-option-label">วันที่แบบตัวเลข</span><span className="settings-option-example">14/12/2569</span></>} />
            </div>
            <p className="settings-footnote mb-0">การตั้งค่านี้มีผลเฉพาะรูปแบบการแสดงผล ไม่เปลี่ยนวันที่ที่บันทึกหรือการคำนวณวันที่ และจัดเก็บแยกตามพนักงานในเบราว์เซอร์นี้เท่านั้น โดยไม่ซิงก์ข้ามอุปกรณ์</p>
          </div>
        </Card.Body>
      </Card>
    </section>

    <section className="settings-section" aria-labelledby="settings-upcoming-title">
      <div className="settings-section-heading"><div><h2 id="settings-upcoming-title">การตั้งค่าเพิ่มเติม</h2><p>ปรับแต่งสีสันของ MECHA ให้เหมาะกับการใช้งานของคุณ</p></div></div>
      <Card id="settings-appearance" className="settings-card settings-theme-card">
        <Card.Body>
          <div className="settings-card-heading">
            <span className="settings-icon-tile"><Sparkles size={19} aria-hidden="true" /></span>
            <div><h3 className="settings-card-title">ธีมสี</h3><p className="settings-card-description">เลือกธีมสีอ่อน ระบบจะเปลี่ยนสีพื้นหลัง แถบเมนู ตัวอักษร และสีเน้นทันที</p></div>
          </div>
          <div className="settings-theme-block">
            <p id="theme-description" className="settings-theme-description">บันทึกแยกตามพนักงานในเบราว์เซอร์นี้</p>
            <div className="settings-theme-options" role="radiogroup" aria-label="เลือกธีมสี" aria-describedby="theme-description">
              <Form.Check type="radio" id="theme-mecha-blue" name="app-theme" value={THEMES.MECHA_BLUE} checked={theme === THEMES.MECHA_BLUE} onChange={() => setTheme(THEMES.MECHA_BLUE)} className={`settings-theme-option${theme === THEMES.MECHA_BLUE ? ' is-selected' : ''}`} label={<>
                <span className="settings-theme-preview theme-preview-blue" aria-hidden="true"><span /><span /><i /></span>
                <span className="settings-theme-option-copy"><span className="settings-option-label">MECHA Blue</span><span className="settings-theme-note">น้ำเงินและขาว · ธีมเริ่มต้น</span></span>
                {theme === THEMES.MECHA_BLUE && <Badge bg="primary" className="settings-theme-selected">เลือกอยู่</Badge>}
              </>} />
              <Form.Check type="radio" id="theme-mecha-violet" name="app-theme" value={THEMES.MECHA_VIOLET} checked={theme === THEMES.MECHA_VIOLET} onChange={() => setTheme(THEMES.MECHA_VIOLET)} className={`settings-theme-option${theme === THEMES.MECHA_VIOLET ? ' is-selected' : ''}`} label={<>
                <span className="settings-theme-preview theme-preview-violet" aria-hidden="true"><span /><span /><i /></span>
                <span className="settings-theme-option-copy"><span className="settings-option-label">MECHA Violet</span><span className="settings-theme-note">ม่วงและขาว</span></span>
                {theme === THEMES.MECHA_VIOLET && <Badge bg="primary" className="settings-theme-selected">เลือกอยู่</Badge>}
              </>} />
            </div>
          </div>
        </Card.Body>
      </Card>
      <div className="settings-preview-grid settings-preview-grid-upcoming">
        <ComingSoonCard id="settings-notifications" title="การแจ้งเตือน" description="จัดการวิธีรับการแจ้งเตือนที่เกี่ยวข้องกับงาน" icon={Bell} preview={<><span className="settings-preview-dot" /><span className="settings-preview-line" /><span className="settings-preview-line is-short" /></>} />
        <Card id="settings-workspace-preferences" className="settings-card settings-browser-defaults-card">
          <Card.Body>
            <div className="settings-card-heading">
              <span className="settings-icon-tile"><LayoutDashboard size={19} aria-hidden="true" /></span>
              <div><h3 className="settings-card-title">ค่าเริ่มต้นมุมมอง</h3><p className="settings-card-description">กำหนดมุมมองเริ่มต้นของหน้าโปรเจกต์และงานในเบราว์เซอร์นี้</p></div>
            </div>
            <p className="settings-footnote">บันทึกแยกตามพนักงานในเบราว์เซอร์นี้ ไม่ซิงก์ข้ามอุปกรณ์หรือโปรไฟล์เบราว์เซอร์ และมีผลต่อมุมมองเริ่มต้นเท่านั้น คุณยังสลับมุมมองได้เองทุกครั้ง</p>
            <div className="settings-view-defaults">
              <div className="settings-preference-block">
                <h4 id="projects-view-default-label">มุมมองเริ่มต้นของโปรเจกต์</h4>
                <div className="settings-date-options" role="radiogroup" aria-labelledby="projects-view-default-label">
                  <Form.Check type="radio" id="projects-default-card" name="projects-default-view" value={PROJECT_VIEW_DEFAULTS.CARD} checked={viewPreferences.projects === PROJECT_VIEW_DEFAULTS.CARD} onChange={() => setViewPreference('projects', PROJECT_VIEW_DEFAULTS.CARD)} className={`settings-date-option${viewPreferences.projects === PROJECT_VIEW_DEFAULTS.CARD ? ' is-selected' : ''}`} label={<span className="settings-option-label">มุมมองการ์ด</span>} />
                  <Form.Check type="radio" id="projects-default-table" name="projects-default-view" value={PROJECT_VIEW_DEFAULTS.TABLE} checked={viewPreferences.projects === PROJECT_VIEW_DEFAULTS.TABLE} onChange={() => setViewPreference('projects', PROJECT_VIEW_DEFAULTS.TABLE)} className={`settings-date-option${viewPreferences.projects === PROJECT_VIEW_DEFAULTS.TABLE ? ' is-selected' : ''}`} label={<span className="settings-option-label">มุมมองตาราง</span>} />
                </div>
              </div>
              <div className="settings-preference-block">
                <h4 id="tasks-view-default-label">มุมมองเริ่มต้นของงาน</h4>
                <div className="settings-date-options" role="radiogroup" aria-labelledby="tasks-view-default-label">
                  <Form.Check type="radio" id="tasks-default-list" name="tasks-default-view" value={TASK_VIEW_DEFAULTS.LIST} checked={viewPreferences.tasks === TASK_VIEW_DEFAULTS.LIST} onChange={() => setViewPreference('tasks', TASK_VIEW_DEFAULTS.LIST)} className={`settings-date-option${viewPreferences.tasks === TASK_VIEW_DEFAULTS.LIST ? ' is-selected' : ''}`} label={<span className="settings-option-label">มุมมองรายการ</span>} />
                  <Form.Check type="radio" id="tasks-default-kanban" name="tasks-default-view" value={TASK_VIEW_DEFAULTS.KANBAN} checked={viewPreferences.tasks === TASK_VIEW_DEFAULTS.KANBAN} onChange={() => setViewPreference('tasks', TASK_VIEW_DEFAULTS.KANBAN)} className={`settings-date-option${viewPreferences.tasks === TASK_VIEW_DEFAULTS.KANBAN ? ' is-selected' : ''}`} label={<span className="settings-option-label">มุมมองบอร์ด</span>} />
                </div>
              </div>
            </div>
          </Card.Body>
        </Card>
      </div>
    </section>
  </main>;
}
