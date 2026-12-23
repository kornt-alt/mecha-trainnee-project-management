// Backend Project Details view for authenticated project and task workflows.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Form, Spinner, Stack } from 'react-bootstrap';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  createTask, getProject, listAssignableEmployees, listProjectTasks,
  listTasksForReview, listMyTasks, reviewTask, submitTask,
} from '../../services/workflowApi';
import { useLoginSession } from '../../utils/session';

export default function BackendProjectDetail() {
  const session = useLoginSession();
  const { projectId } = useParams();
  const [searchParams] = useSearchParams();
  const requestedTaskId = searchParams.get('taskId');
  const isAdmin = session?.role === 'ADMIN';
  const [project, setProject] = useState(null);
  const [tasks, setTasks] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [reviewTasks, setReviewTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const focusedTask = requestedTaskId ? tasks.find((task) => String(task.id) === String(requestedTaskId)) : null;
  const [taskForm, setTaskForm] = useState({ title: '', description: '', assigneeId: '', dueDate: '' });
  const [submission, setSubmission] = useState('');
  const [revisionReason, setRevisionReason] = useState({});
  const requestVersion = useRef(0);

  const load = useCallback(async () => {
    const version = ++requestVersion.current; setLoading(true); setError(''); setNotice('');
    try {
      const [projectData, projectTasks] = await Promise.all([getProject(projectId), listProjectTasks(projectId)]);
      if (version !== requestVersion.current) return;
      setProject(projectData); setTasks(projectTasks || []);
      if (isAdmin) {
        const [employeeRows, reviewRows] = await Promise.all([listAssignableEmployees(), listTasksForReview()]);
        if (version !== requestVersion.current) return;
        setEmployees(employeeRows || []); setReviewTasks((reviewRows || []).filter((task) => String(task.projectId) === String(projectId)));
        setTaskForm((current) => ({ ...current, assigneeId: current.assigneeId || String(employeeRows?.[0]?.id || '') }));
      } else if (session?.role === 'USER') {
        const mine = await listMyTasks();
        setTasks((projectTasks || []).filter((task) => mine.some((item) => String(item.id) === String(task.id))));
      }
    } catch (err) { if (version === requestVersion.current) setError(err?.message || 'โหลดข้อมูลโปรเจกต์ไม่สำเร็จ'); }
    finally { if (version === requestVersion.current) setLoading(false); }
  }, [isAdmin, projectId, session?.role]);

  useEffect(() => { load(); return () => { requestVersion.current += 1; }; }, [load]);

  const run = async (action, message) => {
    setBusy(true); setError(''); setNotice('');
    try { await action(); setNotice(message); await load(); }
    catch (err) { setError(err?.message || 'ดำเนินการไม่สำเร็จ'); }
    finally { setBusy(false); }
  };

  if (loading) return <section className="project-detail" role="status"><Spinner animation="border" /><span className="visually-hidden">กำลังโหลด</span></section>;
  if (error) return <section className="project-detail"><Alert variant="danger" role="alert">{error}</Alert><Link to="/projects" className="btn btn-primary">กลับไปหน้าโปรเจกต์</Link></section>;
  if (!project) return <section className="project-detail"><Alert variant="warning">ไม่พบโปรเจกต์</Alert><Link to="/projects" className="btn btn-primary">กลับไปหน้าโปรเจกต์</Link></section>;

  return <section className="project-detail" aria-labelledby="backend-project-title"><Stack gap={3} className="p-3">
    <div><Link to="/projects">← โปรเจกต์</Link><h1 id="backend-project-title" className="page-title">{project.name}</h1><p className="text-muted">ข้อมูลจาก Backend · โหมด {isAdmin ? 'ผู้ดูแลระบบ' : 'พนักงาน'}</p></div>
    {notice && <Alert variant="success" role="status">{notice}</Alert>}
    {requestedTaskId && !focusedTask && !loading && <Alert variant="warning" role="alert">ไม่พบงานที่เกี่ยวข้อง หรือคุณไม่มีสิทธิ์เข้าถึงงานนี้</Alert>}
    {focusedTask && <Alert variant="info" role="status">กำลังแสดงงานที่เลือก: {focusedTask.title}</Alert>}
    {error && <Alert variant="danger" role="alert">{error}</Alert>}
    {isAdmin && <Card><Card.Header>สร้างและมอบหมายงาน</Card.Header><Card.Body><Form onSubmit={(event) => { event.preventDefault(); run(() => createTask(projectId, taskForm), 'สร้างและมอบหมายงานแล้ว'); }}>
      <Form.Control className="mb-2" required maxLength={200} placeholder="ชื่องาน" value={taskForm.title} onChange={(event) => setTaskForm({ ...taskForm, title: event.target.value })} />
      <Form.Control className="mb-2" as="textarea" placeholder="รายละเอียด" value={taskForm.description} onChange={(event) => setTaskForm({ ...taskForm, description: event.target.value })} />
      <Form.Select className="mb-2" required value={taskForm.assigneeId} onChange={(event) => setTaskForm({ ...taskForm, assigneeId: event.target.value })}>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name} ({employee.id})</option>)}</Form.Select>
      <Form.Control className="mb-2" type="date" value={taskForm.dueDate} onChange={(event) => setTaskForm({ ...taskForm, dueDate: event.target.value })} />
      <Button type="submit" disabled={busy || !taskForm.assigneeId}>สร้างงาน</Button>
    </Form></Card.Body></Card>}
    <Card><Card.Header>งานในโปรเจกต์</Card.Header><Card.Body>{tasks.length === 0 ? 'ยังไม่มีงานในโปรเจกต์นี้' : tasks.map((task) => <Card key={task.id} id={`backend-task-${task.id}`} className={`mb-2 ${focusedTask && String(focusedTask.id) === String(task.id) ? 'border-primary' : ''}`}><Card.Body><strong>{task.title}</strong><div>{task.status}</div>{!isAdmin && task.status !== 'pending_review' && task.status !== 'completed' && <Form onSubmit={(event) => { event.preventDefault(); run(() => submitTask(task.id, submission), 'ส่งงานให้ผู้ดูแลตรวจแล้ว'); }}><Form.Control required as="textarea" className="my-2" placeholder="รายละเอียดผลงาน" value={submission} onChange={(event) => setSubmission(event.target.value)} /><Button type="submit" disabled={busy}>ส่งงาน</Button></Form>}</Card.Body></Card>)}</Card.Body></Card>
    {isAdmin && <Card><Card.Header>งานรอตรวจ</Card.Header><Card.Body>{reviewTasks.length === 0 ? 'ยังไม่มีงานรอตรวจ' : reviewTasks.map((task) => <Card key={task.id} className="mb-2"><Card.Body><strong>{task.title}</strong><div>{task.assigneeName}</div><Form.Control className="my-2" placeholder="เหตุผล (กรณีขอแก้ไข)" value={revisionReason[task.id] || ''} onChange={(event) => setRevisionReason({ ...revisionReason, [task.id]: event.target.value })} /><Button className="me-2" disabled={busy} onClick={() => run(() => reviewTask(task.id, 'approve', ''), 'อนุมัติงานแล้ว')}>อนุมัติ</Button><Button variant="warning" disabled={busy || !revisionReason[task.id]?.trim()} onClick={() => run(() => reviewTask(task.id, 'request_revision', revisionReason[task.id]), 'ส่งคำขอแก้ไขแล้ว')}>ขอแก้ไข</Button></Card.Body></Card>)}</Card.Body></Card>}
  </Stack></section>;
}
