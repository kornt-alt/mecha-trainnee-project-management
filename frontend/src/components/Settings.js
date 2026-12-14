// Personal settings page for employee-scoped presentation preferences.
import { Card, Form, Badge } from 'react-bootstrap';
import { hasAuthenticatedEmployee, useLoginSession } from '../utils/session';
import { DATE_FORMATS, useEmployeeDateFormat } from '../utils/datePreferences';
import { Bell, CalendarDays, Clock, LayoutDashboard, Sliders, Sparkles } from './common/Icons';
import './settings.css';

const SETTINGS_SECTIONS = [
  { id: 'general', label: 'General', icon: Sliders, available: true },
  { id: 'appearance', label: 'Appearance', icon: Sparkles },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'workspace-preferences', label: 'Workspace Preferences', icon: LayoutDashboard },
];

function ComingSoonCard({ id, title, description, icon: Icon, preview }) {
  return <Card id={id} className="settings-preview-card h-100">
    <Card.Body>
      <div className="settings-preview-heading">
        <span className="settings-icon-tile"><Icon size={18} /></span>
        <Badge bg="light" text="secondary" className="settings-coming-soon">Coming Soon</Badge>
      </div>
      <h2 className="settings-card-title">{title}</h2>
      <p className="settings-card-description">{description}</p>
      <div className="settings-preview-sample" aria-hidden="true">{preview}</div>
    </Card.Body>
  </Card>;
}

export default function Settings() {
  const session = useLoginSession();
  const [dateFormat, setDateFormat] = useEmployeeDateFormat();
  if (!hasAuthenticatedEmployee(session)) {
    return <section className="settings-page" role="status"><h1 className="settings-page-title">Personal Settings</h1><p className="text-muted mb-0">กรุณาเข้าสู่ระบบเพื่อดูและบันทึกการตั้งค่าส่วนบุคคล</p></section>;
  }

  return <main className="settings-page" aria-labelledby="settings-title">
    <header className="settings-page-header">
      <div>
        <p className="settings-eyebrow">ACCOUNT</p>
        <h1 id="settings-title" className="settings-page-title">Personal Settings</h1>
        <p className="settings-page-description">จัดการการตั้งค่าส่วนบุคคลสำหรับประสบการณ์การใช้งานของคุณ</p>
      </div>
    </header>

    <nav className="settings-section-nav" aria-label="Settings sections">
      {SETTINGS_SECTIONS.map(({ id, label, icon: Icon, available }) => (
        <a key={id} href={`#settings-${id}`} className={`settings-section-link${available ? ' is-active' : ' is-upcoming'}`} aria-current={available ? 'page' : undefined}>
          <Icon size={16} /><span>{label}</span>{!available && <span className="settings-nav-soon">Soon</span>}
        </a>
      ))}
    </nav>

    <section id="settings-general" className="settings-section" aria-labelledby="settings-general-title">
      <div className="settings-section-heading">
        <div><h2 id="settings-general-title">General</h2><p>ตั้งค่ารูปแบบข้อมูลที่แสดงในบัญชีของคุณ</p></div>
      </div>
      <Card className="settings-card">
        <Card.Body>
          <div className="settings-card-heading">
            <span className="settings-icon-tile"><CalendarDays size={19} /></span>
            <div><h3 className="settings-card-title">Date &amp; Time</h3><p className="settings-card-description">กำหนดรูปแบบวันที่ที่ใช้แสดงทั่วทั้งระบบ</p></div>
          </div>
          <div className="settings-preference-block">
            <div className="settings-preference-label"><div><h4>Date Format</h4><p>เลือกวิธีแสดงวันที่ในหน้ารายการและรายละเอียด</p></div><Clock size={17} className="settings-muted-icon" /></div>
            <div className="settings-date-options" role="radiogroup" aria-label="Date Format">
              <Form.Check type="radio" id="date-format-thai" name="date-format" value={DATE_FORMATS.THAI_ABBREVIATED} checked={dateFormat === DATE_FORMATS.THAI_ABBREVIATED} onChange={() => setDateFormat(DATE_FORMATS.THAI_ABBREVIATED)} className={`settings-date-option${dateFormat === DATE_FORMATS.THAI_ABBREVIATED ? ' is-selected' : ''}`} label={<><span className="settings-option-label">Thai Short Date</span><span className="settings-option-example">14 ธ.ค. 2569</span></>} />
              <Form.Check type="radio" id="date-format-numeric" name="date-format" value={DATE_FORMATS.NUMERIC} checked={dateFormat === DATE_FORMATS.NUMERIC} onChange={() => setDateFormat(DATE_FORMATS.NUMERIC)} className={`settings-date-option${dateFormat === DATE_FORMATS.NUMERIC ? ' is-selected' : ''}`} label={<><span className="settings-option-label">Numeric Date</span><span className="settings-option-example">14/12/2569</span></>} />
            </div>
            <p className="settings-footnote mb-0">การตั้งค่านี้มีผลเฉพาะการแสดงผล ไม่เปลี่ยนวันที่ที่บันทึกหรือการคำนวณวันที่</p>
          </div>
        </Card.Body>
      </Card>
    </section>

    <section className="settings-section" aria-labelledby="settings-upcoming-title">
      <div className="settings-section-heading"><div><h2 id="settings-upcoming-title">More preferences</h2><p>การตั้งค่าเพิ่มเติมที่กำลังจะพร้อมใช้งาน</p></div></div>
      <div className="settings-preview-grid">
        <ComingSoonCard id="settings-appearance" title="Appearance" description="ปรับแต่งรูปลักษณ์และธีมของพื้นที่ทำงาน" icon={Sparkles} preview={<><span className="settings-preview-swatch is-blue" /><span className="settings-preview-swatch" /><span className="settings-preview-line" /></>} />
        <ComingSoonCard id="settings-notifications" title="Notifications" description="จัดการวิธีรับการแจ้งเตือนที่เกี่ยวข้องกับงาน" icon={Bell} preview={<><span className="settings-preview-dot" /><span className="settings-preview-line" /><span className="settings-preview-line is-short" /></>} />
        <ComingSoonCard id="settings-workspace-preferences" title="Workspace Preferences" description="กำหนดค่าการแสดงผลและค่าเริ่มต้นของพื้นที่ทำงาน" icon={LayoutDashboard} preview={<><span className="settings-preview-block" /><span className="settings-preview-block" /><span className="settings-preview-block" /></>} />
      </div>
    </section>
  </main>;
}
