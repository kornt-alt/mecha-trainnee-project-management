// frontend/src/components/Reports.js — หน้ารายงาน: ภาพรวมผู้บริหาร (บนสุด, reports/ExecutiveOverview.js) + สถิติสรุปเดิม
// คำนวณสถิติและตัวชี้วัดจาก MockDataContext (Projects + Tasks) — รายงานตามข้อมูลล่าสุด
// ตัดส่วนชั่วโมงตามแผนก / การ์ด Trainee / ชั่วโมงบันทึกสะสมออกแล้ว (ข้อมูลว่าง แสดง 0 หรือชื่อตายตัว — ไม่เก็บชั่วโมงทำงานแล้ว)
import React, { useMemo, useState } from 'react';
import { Button, Card, Col, Form, ProgressBar, Row } from 'react-bootstrap';
import { useLoad } from '../utils/api';
import ExecutiveOverview from './reports/ExecutiveOverview';
import { Folder } from './common/Icons';
import useLocalDay from '../utils/useLocalDay';
import { toLocalDateKey } from '../utils/localDate';

import { buildReportCsv, filterReportData, projectHealth, projectSpend } from '../utils/executiveMetrics';
import { ownerOf } from '../utils/projectTrackingUtils';

export default function Reports() {
  // Projects + Tasks จาก Context — สถิติรายงานตามข้อมูลล่าสุดจากหน้าโปรเจกต์/งาน (mock-only phase)
  const { data: projectsData, loading: projectsLoading, error: projectsError } = useLoad('/projects');
  const { data: tasksData, loading: tasksLoading, error: tasksError } = useLoad('/tasks');
  const { data: employeesData, loading: employeesLoading, error: employeesError } = useLoad('/employees');
  const { data: departmentsData } = useLoad('/departments');
  const allProjects = useMemo(() => (Array.isArray(projectsData) ? projectsData : []), [projectsData]);
  const allTasks = useMemo(() => (Array.isArray(tasksData) ? tasksData : []), [tasksData]);
  const employees = useMemo(() => (Array.isArray(employeesData) ? employeesData.filter((person) => person.isActive !== false) : []), [employeesData]);
  const projectCosts = [];
  const departments = Array.isArray(departmentsData) ? departmentsData : [];
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [departmentId, setDepartmentId] = useState('all');
  const [projectId, setProjectId] = useState('all');

  const { projects: projectsList, tasks: tasksList } = useMemo(
    () => filterReportData({
      projects: allProjects,
      tasks: allTasks,
      employees,
      startDate,
      endDate,
      departmentId,
      projectId,
    }),
    [allProjects, allTasks, employees, startDate, endDate, departmentId, projectId],
  );

  const hasActiveFilters = Boolean(startDate || endDate || departmentId !== 'all' || projectId !== 'all');
  const isInvalidDateRange = Boolean(startDate && endDate && startDate > endDate);
  const resetFilters = () => {
    setStartDate('');
    setEndDate('');
    setDepartmentId('all');
    setProjectId('all');
  };

  const handleExportCsv = () => {
    const csvRows = projectsList.map((project) => {
      const related = tasksList.filter((task) => String(task.projectId) === String(project.id));
      const done = related.filter((task) => task.status === 'completed').length;
      return {
        project,
        owner: ownerOf(project)?.name || project.owner || '—',
        health: projectHealth(project, related, { costs: projectCosts }),
        done,
        total: related.length,
        percent: related.length ? Math.round((done / related.length) * 100) : (project.status === 'done' ? 100 : 0),
        spend: projectSpend(project, projectCosts),
      };
    });
    const csv = buildReportCsv(csvRows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `mecha-report-${toLocalDateKey(new Date())}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  // วันนี้ตามเวลาเครื่อง (YYYY-MM-DD)
  const now = useLocalDay();
  const today = toLocalDateKey(now);

  // 1. สรุปข้อมูลโปรเจกต์
  const totalProjects = projectsList.length;
  const completedProjects = projectsList.filter((p) => p.status === 'done' || p.status === 'completed').length;
  const projectCompletionRate = totalProjects > 0 ? Math.round((completedProjects / totalProjects) * 100) : 0;

  // 2. สรุปข้อมูลงาน
  const totalTasks = tasksList.length;
  const completedTasks = tasksList.filter((t) => t.status === 'completed').length;
  const unfinishedTasks = totalTasks - completedTasks;
  const overdueTasks = tasksList.filter((t) => t.status !== 'completed' && t.dueDate && t.dueDate < today).length;
  const taskCompletionRate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  // 3. สรุปงานแยกตามประเภท (Categories)
  const categoryStats = useMemo(() => {
    const counts = {};
    tasksList.forEach((t) => {
      const cat = t.category || 'ทั่วไป';
      counts[cat] = (counts[cat] || 0) + 1;
    });
    return Object.entries(counts).map(([name, count]) => ({
      name,
      count,
      pct: totalTasks > 0 ? Math.round((count / totalTasks) * 100) : 0,
    }));
  }, [tasksList, totalTasks]);

  return (
    <div className="reports-container">
      {(projectsLoading || tasksLoading || employeesLoading) && <p role="status">กำลังโหลดรายงาน...</p>}
      {(projectsError || tasksError || employeesError) && <p className="text-danger" role="alert">{projectsError || tasksError || employeesError}</p>}
      {/* ── แถบหัวข้อ ─────────────────────────────────────────── */}
      <div className="d-flex flex-column flex-md-row justify-content-between align-items-start align-items-md-center gap-2 mb-3">
        <div>
          <h1 className="page-title mb-1">รายงาน</h1>
          <p className="text-muted small mb-0">
            ภาพรวมทุกโปรเจกต์สำหรับผู้บริหาร — คำนวณจากงานที่ทีมอัปเดตอยู่แล้ว ไม่ต้องทำรายงานเพิ่ม
          </p>
        </div>
        <Button variant="outline-primary" size="sm" onClick={handleExportCsv}>
          ส่งออก CSV
        </Button>
      </div>

      {/* ── ตัวกรองรายงาน ─────────────────────────────────────── */}
      <Card className="border-0 shadow-sm p-3 mb-4 bg-white">
        <Row className="g-2 align-items-end">
          <Col xs={6} md={3} lg={2}>
            <Form.Label className="small text-muted mb-1">ตั้งแต่วันที่</Form.Label>
            <Form.Control type="date" size="sm" aria-label="ตั้งแต่วันที่" max={endDate || undefined} isInvalid={isInvalidDateRange} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Col>
          <Col xs={6} md={3} lg={2}>
            <Form.Label className="small text-muted mb-1">ถึงวันที่</Form.Label>
            <Form.Control type="date" size="sm" aria-label="ถึงวันที่" min={startDate || undefined} isInvalid={isInvalidDateRange} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </Col>
          <Col xs={12} md={3} lg={3}>
            <Form.Label className="small text-muted mb-1">แผนก</Form.Label>
            <Form.Select size="sm" aria-label="กรองตามแผนก" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
              <option value="all">ทุกแผนก</option>
              {departments.map((dept) => (
                <option key={dept.id} value={dept.id}>{dept.name}</option>
              ))}
            </Form.Select>
          </Col>
          <Col xs={12} md={3} lg={3}>
            <Form.Label className="small text-muted mb-1">โปรเจกต์</Form.Label>
            <Form.Select size="sm" aria-label="กรองตามโปรเจกต์" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="all">ทุกโปรเจกต์</option>
              {allProjects.map((proj) => (
                <option key={proj.id} value={proj.id}>{proj.name}</option>
              ))}
            </Form.Select>
          </Col>
          <Col xs={12} lg={2} className="d-flex justify-content-lg-end">
            <Button variant="outline-secondary" size="sm" onClick={resetFilters} disabled={!hasActiveFilters} className="w-100">
              ล้างตัวกรอง
            </Button>
          </Col>
        </Row>
        {isInvalidDateRange && (
          <div className="text-danger small mt-2" role="alert">
            วันที่เริ่มต้นต้องไม่มากกว่าวันที่สิ้นสุด
          </div>
        )}
      </Card>

      <ExecutiveOverview projects={projectsList} tasks={tasksList} employees={employees} />

      <h2 className="h5 fw-bold text-ink mb-3">สถิติสรุป</h2>

      {/* ── การ์ดสรุปตัวชี้วัดหลัก 4 ใบ ─────────────────────────── */}
      <Row className="g-3 mb-4">
        <Col xs={12} sm={6} lg={4}>
          <Card className="border-0 shadow-sm p-3 h-100 bg-white">
            <span className="small text-muted fw-medium mb-1">อัตราความสำเร็จโปรเจกต์</span>
            <div className="h3 fw-bold text-primary mb-1">{projectCompletionRate}%</div>
            <div className="small text-muted">
              เสร็จ {completedProjects} จาก {totalProjects} โปรเจกต์
            </div>
            <ProgressBar now={projectCompletionRate} variant="primary" className="mt-2" style={{ height: 6 }} />
          </Card>
        </Col>

        <Col xs={12} sm={6} lg={4}>
          <Card className="border-0 shadow-sm p-3 h-100 bg-white">
            <span className="small text-muted fw-medium mb-1">อัตราความสำเร็จงาน</span>
            <div className="h3 fw-bold text-success mb-1">{taskCompletionRate}%</div>
            <div className="small text-muted">
              เสร็จ {completedTasks} จาก {totalTasks} งาน
            </div>
            <ProgressBar now={taskCompletionRate} variant="success" className="mt-2" style={{ height: 6 }} />
          </Card>
        </Col>

        <Col xs={12} sm={6} lg={4}>
          <Card className="border-0 shadow-sm p-3 h-100 bg-white">
            <span className="small text-muted fw-medium mb-1">งานค้างและเลยกำหนด</span>
            <div className="h3 fw-bold text-danger mb-1">{overdueTasks} <small className="h6 text-muted">เลยกำหนด</small></div>
            <div className="small text-muted">
              จากงานค้างทั้งหมด {unfinishedTasks} รายการ
            </div>
            <ProgressBar
              now={unfinishedTasks > 0 ? (overdueTasks / unfinishedTasks) * 100 : 0}
              variant="danger"
              className="mt-2"
              style={{ height: 6 }}
            />
          </Card>
        </Col>

      </Row>

      {/* ── แถวที่ 3: สัดส่วนงานแยกตามประเภท ─────────────────────── */}
      <Card className="border-0 shadow-sm bg-white">
        <Card.Header className="bg-white border-bottom py-3 px-3">
          <div className="d-flex align-items-center gap-2">
            <div className="panel-icon-wrap text-primary">
              <Folder size={18} />
            </div>
            <h3 className="panel-title mb-0">สัดส่วนงานแยกตามหมวดหมู่</h3>
          </div>
        </Card.Header>
        <Card.Body className="p-3">
          {categoryStats.length === 0 ? (
            <p className="text-muted small mb-0 text-center py-2">ไม่พบงานที่ตรงกับตัวกรอง</p>
          ) : (
            /* row-cols-*: จอเล็ก 2 คอลัมน์/แถว → md 3 → lg 5 (เทียบเท่าเดิม xs={6} md={4} lg~2.4 แต่ใช้ค่าที่ Bootstrap รองรับ) */
            <Row className="g-3 row-cols-2 row-cols-md-3 row-cols-lg-5">
              {categoryStats.map((cat) => (
                <Col key={cat.name}>
                  <div className="p-3 border rounded text-center h-100">
                    <span className="small text-muted d-block mb-1">{cat.name}</span>
                    <div className="h4 fw-bold text-ink mb-1">{cat.count} <small className="small fw-normal text-muted">งาน</small></div>
                    <span className="badge bg-light text-muted border">{cat.pct}% ของทั้งหมด</span>
                  </div>
                </Col>
              ))}
            </Row>
          )}
        </Card.Body>
      </Card>
    </div>
  );
}
