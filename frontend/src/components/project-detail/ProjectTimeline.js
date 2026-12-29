// Task timeline rendered from project dates and shared task records.
// ใต้แถวงานมีแถวย่อยของรายการเช็กลิสต์: ติ๊กเสร็จแล้ว = จุดเขียวที่วันที่ติ๊ก (completedAt — ระบบบันทึกเอง ไม่ต้องกรอก) · ยังไม่เสร็จ = แถบจางเท่าช่วงงาน
import { Fragment, useMemo } from 'react';
import { Card } from 'react-bootstrap';
import { useMockData } from '../../context/MockDataContext';
import { today } from '../../utils/projectTrackingUtils';
import { formatDateDisplay, useEmployeeDateFormat } from '../../utils/datePreferences';

const parseDay = (value) => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(timestamp) ? timestamp : null;
};
const monthStart = (timestamp) => Date.UTC(new Date(timestamp).getUTCFullYear(), new Date(timestamp).getUTCMonth(), 1);
const monthLabel = (timestamp) => new Intl.DateTimeFormat('th-TH-u-ca-gregory', { month: 'short', year: 'numeric' }).format(new Date(timestamp));
// completedAt (ISO เวลาเต็ม) → YYYY-MM-DD ตามเวลาเครื่อง
const localDay = (value) => {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const statusColor = {
  not_started: '#94A3B8',
  in_progress: '#2F5BD0',
  pending_review: '#7C4DDB',
  completed: '#15803D',
};

export default function ProjectTimeline({ projectId, onOpenTask }) {
  const { projects, tasks, employees } = useMockData();
  const personName = (id) => employees.find((person) => String(person.id) === String(id))?.name || id || '-';
  const [dateFormat] = useEmployeeDateFormat();
  const project = projects.find((item) => String(item.id) === String(projectId));
  const rangeStart = project ? project.startDate || today() : today();
  const rangeEnd = project ? project.dueDate || rangeStart : rangeStart;
  const rangeStartDay = parseDay(rangeStart);
  const rangeEndDay = parseDay(rangeEnd);
  const spanDays = Math.max(1, Math.round((rangeEndDay - rangeStartDay) / 86400000) + 1);
  const projectTasks = useMemo(() => tasks.filter((task) => String(task.projectId) === String(projectId))
    .filter((task) => {
      const startDay = parseDay(task.startDate || task.dueDate);
      const endDay = parseDay(task.dueDate || task.startDate);
      // แสดงเฉพาะงานที่มีวันที่ถูกต้องและทับซ้อนกับช่วงวันที่ของโปรเจกต์เท่านั้น
      // งานที่อยู่ก่อนหรือหลังช่วงทั้งหมด จะไม่แสดงบนไทม์ไลน์
      return startDay !== null && endDay !== null && endDay >= rangeStartDay && startDay <= rangeEndDay;
    })
    .slice().sort((left, right) => String(left.startDate || left.dueDate || '').localeCompare(String(right.startDate || right.dueDate || ''))), [tasks, projectId, rangeStartDay, rangeEndDay]);
  if (!project) return <div className="project-detail-empty">ไม่พบโปรเจกต์</div>;
  const min = monthStart(rangeStartDay);
  const position = (value) => ((parseDay(value) - rangeStartDay) / 86400000 / spanDays) * 100;
  const ticks = [];
  for (let tick = min; tick <= rangeEndDay; tick = Date.UTC(new Date(tick).getUTCFullYear(), new Date(tick).getUTCMonth() + 1, 1)) {
    ticks.push({ timestamp: tick, left: position(new Date(tick).toISOString().slice(0, 10)), label: monthLabel(tick) });
  }
  const currentDay = today();
  const currentPosition = parseDay(currentDay) >= rangeStartDay && parseDay(currentDay) <= rangeEndDay ? position(currentDay) : null;

  return <>
    <section className="workspace-section" aria-label="ไทม์ไลน์งาน">
      <Card className="workspace-panel workspace-timeline-panel"><Card.Body>
        <div className="workspace-panel-heading workspace-timeline-heading">
          <h2>ไทม์ไลน์งาน</h2>
          <div className="workspace-timeline-legend" aria-label="สัญลักษณ์สถานะ">
            <span><i className="timeline-status-not_started" />ยังไม่เริ่ม</span>
            <span><i className="timeline-status-in_progress" />กำลังทำ</span>
            <span><i className="timeline-status-pending_review" />รอตรวจ</span>
            <span><i className="timeline-status-completed" />เสร็จแล้ว</span>
            <span><i className="timeline-checklist-key" />เช็กลิสต์เสร็จ</span>
            <span><i className="timeline-today-key" />วันนี้</span>
          </div>
        </div>
        <div className="workspace-timeline-scroll" role="region" aria-label="แผนภูมิไทม์ไลน์โปรเจกต์" tabIndex="0">
          <div className="workspace-reference-timeline">
            <div className="workspace-reference-timeline-head"><span /><div>{ticks.map((tick) => <span key={tick.timestamp} style={{ left: `${tick.left}%` }}>{tick.label}</span>)}{currentPosition !== null && <b style={{ left: `${currentPosition}%` }}>วันนี้</b>}</div></div>
            {projectTasks.map((task) => {
              const start = task.startDate || task.dueDate;
              const end = task.dueDate || task.startDate;
              const startDay = parseDay(start);
              const endDay = parseDay(end);
              // ขีดกรอบแถบงานให้อยู่ในช่วงวันที่ของโปรเจกต์เท่านั้น
              // งานที่เริ่มก่อนช่วงจะชิดขอบซ้าย งานที่สิ้นสุดหลังช่วงจะชิดขอบขวา
              const barStart = Math.max(startDay, rangeStartDay);
              const barEnd = Math.min(endDay, rangeEndDay);
              const left = Math.max(0, Math.min(100, ((barStart - rangeStartDay) / 86400000 / spanDays) * 100));
              const width = Math.max(0, Math.min(100 - left, ((Math.max(0, Math.round((barEnd - barStart) / 86400000)) + 1) / spanDays) * 100));
              const overdue = end < currentDay && task.status !== 'completed';
              const items = Array.isArray(task.checklist) ? task.checklist : [];
              return <Fragment key={task.id}><div className="workspace-reference-timeline-row">
                <button type="button" onClick={() => onOpenTask?.(task)} title={task.title}>{task.title}</button>
                <div className="workspace-reference-timeline-track">
                  {ticks.slice(1).map((tick) => <i key={tick.timestamp} style={{ left: `${tick.left}%` }} aria-hidden="true" />)}
                  {currentPosition !== null && <i className="workspace-reference-today" style={{ left: `${currentPosition}%` }} aria-label="วันนี้" />}
                  <span className={overdue ? 'is-overdue' : ''} style={{ left: `${left}%`, width: `${width}%`, backgroundColor: statusColor[task.status] || statusColor.not_started }} title={`${task.title}: ${start ? formatDateDisplay(start, dateFormat) : 'ไม่ระบุ'} – ${end ? formatDateDisplay(end, dateFormat) : 'ไม่ระบุ'}`} />
                </div>
              </div>
              {items.map((item) => {
                const owner = personName(item.ownerId || item.createdBy || task.assigneeId);
                const doneDay = item.completed ? localDay(item.completedAt) : null;
                const dotLeft = doneDay ? Math.max(0, Math.min(100, position(doneDay))) : 0;
                const tip = `${item.title} · ${owner} · ${item.completed ? `เสร็จ${doneDay ? ` ${formatDateDisplay(doneDay, dateFormat)}` : 'แล้ว'}` : 'ยังไม่เสร็จ'}`;
                return <div className="workspace-reference-timeline-row is-checklist" key={`${task.id}-${item.id}`} data-testid="timeline-checklist-row">
                  <button type="button" className={item.completed ? 'is-done' : ''} onClick={() => onOpenTask?.(task)} title={tip}>└ {item.title}</button>
                  <div className="workspace-reference-timeline-track">
                    {currentPosition !== null && <i className="workspace-reference-today" style={{ left: `${currentPosition}%` }} aria-hidden="true" />}
                    {doneDay
                      ? <span className="timeline-checklist-dot is-done" style={{ left: `${dotLeft}%` }} title={tip} aria-label={tip} role="img" />
                      : <span className="timeline-checklist-span" style={{ left: `${left}%`, width: `${width}%` }} title={tip} />}
                  </div>
                </div>;
              })}
              </Fragment>;
            })}
          </div>
        </div>
        <span className="workspace-timeline-caption">แถบสีแดงเข้มที่ขอบหมายถึงเลยกำหนด · จุดเขียวใต้งาน = วันที่ติ๊กรายการเช็กลิสต์เสร็จ · แถบจาง = ยังไม่เสร็จ · กดชื่อเพื่อเปิดรายละเอียด</span>
      </Card.Body></Card>
    </section>
  </>;
}
