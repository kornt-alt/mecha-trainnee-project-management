// frontend/src/components/dashboard/MyWork.js — กล่อง "งานของฉัน" บนหน้าหลัก (UX-11)
//
// แบ่ง 3 กลุ่มตามคนที่ login อยู่ (actorId): ที่ฉันรับผิดชอบ · รอฉันตรวจ · ใกล้/เลยกำหนด
// คลิกงาน → เปิดงานนั้นใน Project Workspace (navigate พร้อม state { openTaskId })
// แยกเป็นฟังก์ชัน pure (groupMyTasks) ไว้ให้หน้าอื่น/เทสใช้ซ้ำได้
import React, { useLayoutEffect, useRef } from 'react';
import { Card } from 'react-bootstrap';
import { useNavigate } from 'react-router-dom';
import { taskStatusLabel } from '../../utils/labels';
import { CircleAlert, ClipboardCheck, ClipboardList } from '../common/Icons';
import { TaskBlockedBadge } from '../TaskBadges';
import { toLocalDateKey } from '../../utils/localDate';
import { formatDateDisplay, useEmployeeDateFormat } from '../../utils/datePreferences';

const VISIBLE_ITEMS = 4;

// คืน { assigned, review, due } — งานที่เสร็จแล้วไม่นับ · due = งานของฉันที่เลยกำหนดหรือถึงกำหนดภายใน 7 วัน
export function groupMyTasks(tasks, actorId, now = new Date()) {
  const me = String(actorId || '');
  if (!me) return { assigned: [], review: [], due: [] };
  const today = toLocalDateKey(now);
  const weekLater = new Date(now);
  weekLater.setDate(weekLater.getDate() + 7);
  const limit = toLocalDateKey(weekLater);
  const open = tasks.filter((task) => task.status !== 'completed');
  const byDue = (a, b) => String(a.dueDate || '9999').localeCompare(String(b.dueDate || '9999'));
  const assigned = open
    .filter((task) => String(task.assigneeId) === me || (task.collaborators || []).some((id) => String(id) === me))
    .sort(byDue);
  const review = open.filter((task) => task.status === 'pending_review' && String(task.reviewerId) === me).sort(byDue);
  const due = assigned.filter((task) => task.dueDate && task.dueDate <= limit).map((task) => ({ ...task, overdue: task.dueDate < today }));
  return { assigned, review, due };
}

function TaskGroup({ id, title, icon, items, emptyText, onOpen, dateFormat }) {
function TaskGroup({ id, title, icon, items, emptyText, onOpen }) {
  const listRef = useRef(null);

  useLayoutEffect(() => {
    if (items.length <= VISIBLE_ITEMS) return;
    const list = listRef.current;
    const fourthItem = list.children[VISIBLE_ITEMS - 1];

    // Measure the actual rows so wrapped titles and deadlines fit at every width.
    const updateMaxHeight = () => {
      const height = fourthItem.getBoundingClientRect().bottom
        - list.getBoundingClientRect().top + list.scrollTop;
      list.style.setProperty('--my-work-list-max-height', `${Math.ceil(height)}px`);
    };
    updateMaxHeight();

    const observer = new ResizeObserver(updateMaxHeight);
    for (let index = 0; index < VISIBLE_ITEMS; index += 1) {
      observer.observe(list.children[index]);
    }
    return () => {
      observer.disconnect();
      list.style.removeProperty('--my-work-list-max-height');
    };
  }, [items]);

  return (
    <section className="my-work-group" aria-labelledby={id}>
      <h3 id={id} className="my-work-group-title">{icon}<span>{title}</span><span className="my-work-count">{items.length}</span></h3>
      {items.length === 0 ? <p className="my-work-empty">{emptyText}</p> : (
        <ul className="my-work-list" ref={listRef}>
          {items.map((task) => (
            <li key={task.id}>
              <button type="button" className="my-work-item" onClick={() => onOpen(task)}>
                <span className="my-work-item-title">{task.title} <TaskBlockedBadge task={task} /></span>
                <span className="my-work-item-meta">
                  {task.projectName} · {taskStatusLabel(task.status)}
                  {task.dueDate && <> · <span className={task.overdue ? 'text-danger fw-semibold' : ''}>{task.overdue ? 'เลยกำหนด ' : 'ส่ง '}{formatDateDisplay(task.dueDate, dateFormat)}</span></>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function MyWork({ tasks, actorId }) {
  const navigate = useNavigate();
  const [dateFormat] = useEmployeeDateFormat();
  const { assigned, review, due } = groupMyTasks(tasks, actorId);
  const openTask = (task) => navigate(`/projects/${task.projectId}`, { state: { openTaskId: task.id } });

  return (
    <Card className="my-work-card border-0 shadow-sm mb-4" aria-label="งานของฉัน">
      <Card.Body>
        <h2 className="h5 fw-bold text-ink mb-3">งานของฉัน</h2>
        <div className="my-work-grid">
          <TaskGroup id="my-work-assigned" title="ที่ฉันรับผิดชอบ" icon={<ClipboardList size={16} />} items={assigned} emptyText="ยังไม่มีงานที่ต้องทำ" onOpen={openTask} dateFormat={dateFormat} />
          <TaskGroup id="my-work-review" title="รอฉันตรวจ" icon={<ClipboardCheck size={16} />} items={review} emptyText="ไม่มีงานรอตรวจ" onOpen={openTask} dateFormat={dateFormat} />
          <TaskGroup id="my-work-due" title="ใกล้ / เลยกำหนด" icon={<CircleAlert size={16} />} items={due} emptyText="ไม่มีงานใกล้กำหนดใน 7 วัน" onOpen={openTask} dateFormat={dateFormat} />
        </div>
      </Card.Body>
    </Card>
  );
}
