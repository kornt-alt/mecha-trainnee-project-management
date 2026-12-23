// Minimal authenticated screens for persistent project and task workflow actions.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Form, Spinner, Stack } from 'react-bootstrap';
import {
  createProject, createTask, listAssignableEmployees, listMyTasks, listProjects,
  listTasksForReview, reviewTask, submitTask,
} from '../services/workflowApi';
import { useLoginSession } from '../utils/session';

const revisionCorrelationId = () => `revision-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
const revisionLog = (stage, correlationId, taskId, startedAt, extra = {}) => {
  try { console.info('[workflow-revision]', { stage, correlationId, taskId: String(taskId), elapsedMs: Date.now() - startedAt, ...extra }); } catch { /* diagnostics never affect workflows */ }
};

export default function WorkflowWorkspace({ mode }) {
  const session = useLoginSession();
  const isAdmin = session?.role === 'ADMIN';
  const [projects, setProjects] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [projectForm, setProjectForm] = useState({ name: '', description: '' });
  const [taskForm, setTaskForm] = useState({ projectId: '', title: '', description: '', assigneeId: '', dueDate: '' });
  const [submission, setSubmission] = useState({});
  const [revision, setRevision] = useState({});
  const requestSequence = useRef(0);
  const employeeId = session?.employeeId || session?.user?.userid || '';

  const load = useCallback(async () => {
    const requestId = ++requestSequence.current;
    setLoading(true);
    setError('');
    setProjects([]);
    setEmployees([]);
    setTasks([]);
    setSubmission({});
    setRevision({});
    setTaskForm({ projectId: '', title: '', description: '', assigneeId: '', dueDate: '' });
    try {
      if (isAdmin) {
        const [projectRows, employeeRows, reviewRows] = await Promise.all([listProjects(), listAssignableEmployees(), listTasksForReview()]);
        if (requestId !== requestSequence.current) return;
        setProjects(projectRows);
        setEmployees(employeeRows);
        setTasks(mode === 'tasks' ? reviewRows : []);
        setTaskForm({ projectId: String(projectRows[0]?.id || ''), title: '', description: '', assigneeId: String(employeeRows[0]?.id || ''), dueDate: '' });
      } else if (session?.token && session.role === 'USER' && employeeId) {
        const assignedTasks = await listMyTasks();
        if (requestId !== requestSequence.current) return;
        setTasks(assignedTasks);
      } else if (!session?.token) {
        setError('กรุณาเข้าสู่ระบบเพื่อใช้งานข้อมูลจริง');
      } else {
        setError('บัญชีนี้ไม่มีสิทธิ์เข้าถึงรายการงาน');
      }
    } catch (err) {
      if (requestId === requestSequence.current) setError(err.message || 'โหลดข้อมูลไม่สำเร็จ');
    } finally {
      if (requestId === requestSequence.current) setLoading(false);
    }
  }, [isAdmin, mode, employeeId, session?.role, session?.token]);

  useEffect(() => {
    load();
    return () => { requestSequence.current += 1; };
  }, [load]);

  const run = async (action, successMessage) => {
    setBusy(true); setError(''); setNotice('');
    try { await action(); setNotice(successMessage); await load(); }
    catch (err) { setError(err.message || 'บันทึกข้อมูลไม่สำเร็จ'); }
    finally { setBusy(false); }
  };

  const createNewProject = (event) => {
    event.preventDefault();
    run(async () => { const created = await createProject(projectForm); setProjectForm({ name: '', description: '' }); setTaskForm((current) => ({ ...current, projectId: String(created.id) })); }, 'สร้างโปรเจกต์แล้ว');
  };
  const createNewTask = (event) => {
    event.preventDefault();
    run(async () => { await createTask(taskForm.projectId, taskForm); setTaskForm((current) => ({ ...current, title: '', description: '' })); }, 'สร้างและมอบหมายงานแล้ว');
  };
  const requestRevision = (taskId, reason) => {
    const correlationId = revisionCorrelationId();
    const startedAt = Date.now();
    revisionLog('revision_action_started', correlationId, taskId, startedAt);
    revisionLog('revision_validation_completed', correlationId, taskId, startedAt);
    revisionLog('revision_api_request_started', correlationId, taskId, startedAt);
    return run(
      async () => {
        try {
          await reviewTask(taskId, 'request_revision', reason, correlationId);
          revisionLog('revision_api_response_received', correlationId, taskId, startedAt, { status: 200 });
          revisionLog('revision_queue_refresh_started', correlationId, taskId, startedAt);
        } catch (error) {
          revisionLog('revision_api_request_failed', correlationId, taskId, startedAt, { errorCategory: error?.status ? `http_${error.status}` : 'network_or_client' });
          throw error;
        }
      },
      'ส่งงานกลับให้แก้ไขแล้ว',
    ).then((result) => {
      revisionLog('revision_queue_refresh_completed', correlationId, taskId, startedAt);
      revisionLog('revision_action_completed', correlationId, taskId, startedAt);
      return result;
    });
  };

  if (loading) return <div className="p-4 text-center"><Spinner animation="border" role="status" /><span className="visually-hidden">กำลังโหลด</span></div>;

  return (
    <Stack gap={3} className="p-3">
      {error && <Alert variant="danger" role="alert">{error}</Alert>}
      {notice && <Alert variant="success" role="status">{notice}</Alert>}
      {isAdmin && mode === 'projects' && <>
        <Card><Card.Header>สร้างโปรเจกต์</Card.Header><Card.Body><Form onSubmit={createNewProject}>
          <Form.Group className="mb-3"><Form.Label>ชื่อโปรเจกต์</Form.Label><Form.Control required maxLength={200} value={projectForm.name} onChange={(event) => setProjectForm({ ...projectForm, name: event.target.value })} /></Form.Group>
          <Form.Group className="mb-3"><Form.Label>รายละเอียด</Form.Label><Form.Control as="textarea" value={projectForm.description} onChange={(event) => setProjectForm({ ...projectForm, description: event.target.value })} /></Form.Group>
          <Button type="submit" disabled={busy}>สร้างโปรเจกต์</Button>
        </Form></Card.Body></Card>
        <Card><Card.Header>สร้างงานและมอบหมายพนักงาน</Card.Header><Card.Body><Form onSubmit={createNewTask}>
          <Form.Group className="mb-3"><Form.Label>โปรเจกต์</Form.Label><Form.Select required value={taskForm.projectId} onChange={(event) => setTaskForm({ ...taskForm, projectId: event.target.value })}><option value="">เลือกโปรเจกต์</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</Form.Select></Form.Group>
          <Form.Group className="mb-3"><Form.Label>ชื่องาน</Form.Label><Form.Control required maxLength={200} value={taskForm.title} onChange={(event) => setTaskForm({ ...taskForm, title: event.target.value })} /></Form.Group>
          <Form.Group className="mb-3"><Form.Label>รายละเอียด</Form.Label><Form.Control as="textarea" value={taskForm.description} onChange={(event) => setTaskForm({ ...taskForm, description: event.target.value })} /></Form.Group>
          <Form.Group className="mb-3"><Form.Label>มอบหมายให้</Form.Label><Form.Select required value={taskForm.assigneeId} onChange={(event) => setTaskForm({ ...taskForm, assigneeId: event.target.value })}><option value="">เลือกพนักงาน</option>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name} ({employee.id})</option>)}</Form.Select></Form.Group>
          <Form.Group className="mb-3"><Form.Label>กำหนดส่ง</Form.Label><Form.Control type="date" value={taskForm.dueDate} onChange={(event) => setTaskForm({ ...taskForm, dueDate: event.target.value })} /></Form.Group>
          <Button type="submit" disabled={busy || !projects.length || !employees.length}>สร้างและมอบหมายงาน</Button>
          {!projects.length && <div className="text-muted mt-2">สร้างโปรเจกต์ก่อนจึงจะเพิ่มงานได้</div>}
          {!employees.length && <div className="text-muted mt-2">ยังไม่มีพนักงานที่ใช้งานได้</div>}
        </Form></Card.Body></Card>
        <Card><Card.Header>โปรเจกต์ที่บันทึกในระบบ</Card.Header><Card.Body>{projects.length ? projects.map((project) => <div key={project.id}>{project.name} · {project.status}</div>) : 'ยังไม่มีโปรเจกต์'}</Card.Body></Card>
      </>}
      {isAdmin && mode === 'tasks' && <Card><Card.Header>งานที่รอตรวจ</Card.Header><Card.Body>{tasks.length ? tasks.map((task) => { const submitted = [...(task.reviewHistory || [])].reverse().find((entry) => entry.action === 'submitted'); return <Card key={task.id} className="mb-3"><Card.Body><strong>{task.title}</strong><div>{task.projectName} · {task.assigneeName}</div><p>{submitted?.workDescription || task.description}</p><Form.Control className="mb-2" placeholder="เหตุผลกรณีขอแก้ไข" value={revision[task.id] || ''} onChange={(event) => setRevision({ ...revision, [task.id]: event.target.value })} /><Button disabled={busy} onClick={() => run(() => reviewTask(task.id, 'approve', ''), 'อนุมัติงานแล้ว')}>อนุมัติ</Button>{' '}<Button variant="outline-primary" disabled={busy || !revision[task.id]?.trim()} onClick={() => requestRevision(task.id, revision[task.id])}>ขอแก้ไข</Button></Card.Body></Card>; }) : 'ไม่มีงานรอตรวจ'}</Card.Body></Card>}
      {!isAdmin && mode === 'tasks' && <Card><Card.Header>งานที่ได้รับมอบหมาย</Card.Header><Card.Body>{tasks.length ? tasks.map((task) => <Card key={task.id} className="mb-3"><Card.Body><strong>{task.title}</strong><div>{task.projectName} · {task.status === 'pending_review' ? 'รอตรวจ' : task.status === 'completed' ? 'เสร็จแล้ว' : 'กำลังดำเนินการ'}</div><p>{task.description}</p>{task.reviewLastReason && <Alert variant="warning">ข้อเสนอแนะ: {task.reviewLastReason}</Alert>}{task.status !== 'pending_review' && task.status !== 'completed' && <Form onSubmit={(event) => { event.preventDefault(); run(() => submitTask(task.id, submission[task.id]), 'ส่งงานให้ผู้ดูแลตรวจแล้ว'); }}><Form.Group className="mb-2"><Form.Label>รายละเอียดผลงาน</Form.Label><Form.Control required as="textarea" value={submission[task.id] || ''} onChange={(event) => setSubmission({ ...submission, [task.id]: event.target.value })} /></Form.Group><Button type="submit" disabled={busy || !submission[task.id]?.trim()}>ส่งงาน</Button></Form>}</Card.Body></Card>) : 'ยังไม่มีงานที่ได้รับมอบหมาย'}</Card.Body></Card>}
    </Stack>
  );
}
