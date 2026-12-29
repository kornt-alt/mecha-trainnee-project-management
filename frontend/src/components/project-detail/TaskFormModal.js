// frontend/src/components/project-detail/TaskFormModal.js — ฟอร์มสร้าง / แก้ไขงาน (ใช้ทั้งใน workspace และหน้าตารางงาน)
//
// ลดการกรอก (UX-04): เติมผู้รับผิดชอบ / ผู้ตรวจ / กำหนดส่ง / ความสำคัญให้อัตโนมัติ
// ฟิลด์ที่ใช้นาน ๆ ครั้ง (หมวดหมู่ ประโยชน์ ป้าย ไฟล์แนบ) พับไว้ใต้ "ตัวเลือกเพิ่มเติม"
// ไม่มีช่องชั่วโมงแล้ว — Workload วัดจากงานค้าง (utils/workload.js) · ผู้ตรวจเลือก "ตรวจเอง" ได้ (ผู้ตรวจ = ผู้รับผิดชอบ)
import { useEffect, useMemo, useState } from 'react';
import { today } from '../../utils/projectTrackingUtils';
import { Alert, Button, Form, Modal } from 'react-bootstrap';
import { currentEmployees } from '../../data/employeeStore';
import { useMockData } from '../../context/MockDataContext';
import { WORKSPACE_LABEL_PALETTE } from '../TaskBadges';
import { PRIORITY_OPTIONS, TASK_SIZE_HINTS, TASK_SIZE_LABELS } from '../../utils/labels';
import { attachmentService } from '../../utils/attachmentService';
import { isApiMode } from '../../utils/dataSource';
import { ChecklistGroups, moveToChecklistGroup, swapChecklistEntries } from './ChecklistGroups';

const CHECKLIST_TEMPLATES = {
  development: ['วิเคราะห์ความต้องการ', 'พัฒนาตามแบบ', 'ทดสอบด้วยตนเอง', 'ตรวจสอบก่อนส่งตรวจ'],
  testing: ['วางแผนการทดสอบ', 'ทดสอบตามแผน', 'บันทึกผลการทดสอบ', 'สรุปปัญหาที่พบ'],
  documentation: ['ร่างเอกสาร', 'ตรวจทานเนื้อหา', 'แก้ไขตามคอมเมนต์', 'เผยแพร่เอกสาร'],
};
const LABEL_PALETTE = WORKSPACE_LABEL_PALETTE;
// ไม่มีตัวเลือก "ไม่ระบุ" แล้ว — งานใหม่เริ่มที่ "ปกติ" (ข้อมูลเก่าที่เป็น none แสดงเป็นปกติตอนแก้ไข)
const PRIORITIES = PRIORITY_OPTIONS.map((option) => ({ value: option.key, label: option.label }));

const memberIdsOf = (project) => new Set([...(project?.teamMemberIds || []).map(String), String(project?.managerId || ''), String(project?.teamLeadId || '')].filter(Boolean));

// ค่าเริ่มต้นตอนสร้างงาน: ผู้รับผิดชอบ = ตัวเอง (ถ้าเป็นสมาชิก) · ผู้ตรวจ = Team Lead (ชนกับผู้รับผิดชอบ → Owner)
const defaultPeopleFor = (project, actorId) => {
  if (!project) return { assigneeId: '', reviewerId: '', dueDate: '' };
  const memberIds = memberIdsOf(project);
  const assigneeId = memberIds.has(String(actorId)) ? String(actorId) : '';
  const reviewerCandidates = [project.teamLeadId, project.managerId].map((id) => String(id || '')).filter((id) => id && memberIds.has(id) && id !== assigneeId);
  return { assigneeId, reviewerId: reviewerCandidates[0] || '', dueDate: project.dueDate || '' };
};

// ownerId ว่าง = "ผู้รับผิดชอบหลัก" (แปลงเป็น assigneeId ตอนบันทึก — เปลี่ยนผู้รับผิดชอบระหว่างกรอกแล้วตามไปด้วย)
const makeChecklistItem = (title, actorId, ownerId = '') => ({
  id: `check-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  title,
  completed: false,
  createdBy: String(actorId),
  ownerId: ownerId ? String(ownerId) : '',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
});

export default function TaskFormModal({ project: initialProject, task, projects: projectOptions, workspaceMode = false, onClose, onSave }) {
  const { projects, actorId, labels, createLabel, access } = useMockData();
  const availableProjects = projectOptions || projects;
  const [projectId, setProjectId] = useState(String(initialProject?.id ?? task?.projectId ?? ''));
  const project = initialProject || availableProjects.find((item) => String(item.id) === projectId);
  const [form, setForm] = useState(() => {
    const defaults = task ? {} : defaultPeopleFor(project, actorId);
    return {
    title: task?.title || '',
    description: task?.description || '',
    category: task?.category || '',
    priority: !task?.priority || ['none', 'normal'].includes(task.priority) ? 'medium' : task.priority,
    // ขนาดงาน → แต้มภาระงาน (เล็ก 1 / กลาง 3 / ใหญ่ 8) ใช้ในหน้า Workload · ค่าเริ่มต้นกลาง
    size: TASK_SIZE_LABELS[task?.size] ? task.size : 'medium',
    assigneeId: task?.assigneeId || defaults.assigneeId || '',
    reviewerId: task?.reviewerId || defaults.reviewerId || '',
    collaborators: (task?.collaborators || []).map(String),
    startDate: task ? (task.startDate ?? '') : today(),
    dueDate: task?.dueDate || defaults.dueDate || '',
    benefitDetails: task?.benefitDetails || '',
    labelIds: (task?.labelIds || []).map(String),
    attachments: (task?.attachments || []).map((item) => ({ ...item })),
    };
  });
  const [checklist, setChecklist] = useState(() => (task?.checklist || []).map((item) => ({ ...item })));
  const [groups, setGroups] = useState(() => task?.checklistGroups || []);
  const [checklistTitle, setChecklistTitle] = useState('');
  // วันเริ่ม "วันนี้" ที่ระบบเติมให้ ต้องไม่ทำให้กดสร้างไม่ได้: กำหนดส่งก่อนวันนี้และยังไม่แตะช่องวันเริ่ม = ปล่อยว่าง
  const [startTouched, setStartTouched] = useState(false);
  const startDate = !task && !startTouched && form.dueDate && form.dueDate < form.startDate ? '' : form.startDate;
  const [labelName, setLabelName] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const members = useMemo(() => {
    if (!project) return [];
    const ids = memberIdsOf(project);
    // บัญชีที่ปิดแล้วไม่ขึ้นให้เลือก — ยกเว้นคนที่งานนี้ใช้อยู่ (แก้งานเดิมได้โดยค่าไม่หาย)
    const keep = new Set([task?.assigneeId, task?.reviewerId, ...(task?.collaborators || [])].filter(Boolean).map(String));
    return currentEmployees().filter((employee) => ids.has(String(employee.id)) && (employee.isActive !== false || keep.has(String(employee.id))));
  }, [project, task]);
  // แก้ไขงานที่มีข้อมูลเสริมอยู่แล้ว → เปิด "ตัวเลือกเพิ่มเติม" ไว้ให้เห็นเลย
  const hasExtras = Boolean(task && (task.category || task.benefitDetails || (task.labelIds || []).length || (task.attachments || []).length));

  // Revoke cached object URLs when the modal closes so no stale URLs leak.
  useEffect(() => () => attachmentService.cleanupAttachmentService(), []);
  const eligibleCollaborators = members.filter((employee) => String(employee.id) !== String(form.assigneeId));
  // ผู้ตรวจ: คนอื่นในทีม หรือ "ตรวจเอง" (ผู้รับผิดชอบตรวจงานตัวเอง → ปุ่ม "ทำเสร็จ" จบได้เลย ไม่ต้องรอตรวจ)
  const reviewers = members.filter((employee) => String(employee.id) !== String(form.assigneeId));
  const selfReview = Boolean(form.assigneeId) && String(form.reviewerId) === String(form.assigneeId);
  const projectOwner = project?.managerId;

  const set = (key) => (event) => setForm((previous) => ({ ...previous, [key]: event.target.value }));
  const canManageChecklistItem = (item) => !task || String(actorId) === String(projectOwner) || Boolean(project && access.ownsByScope(project))
    || String(item.ownerId || item.createdBy) === String(actorId);
  // กลุ่มเช็กลิสต์ยังไม่มีที่เก็บใน backend — โหมด api ซ่อนไว้ (ไม่งั้นหายหลังโหลดใหม่)
  const canManageGroups = !isApiMode && (!task || (!['pending_review', 'completed'].includes(task.status)
    && (String(actorId) === String(projectOwner) || Boolean(project && access.ownsByScope(project)))));
  const needsUngrouping = (item) => {
    const original = task?.checklist?.find(({ id }) => id === item.id);
    return original?.groupId && !groups.some(({ id }) => id === original.groupId);
  };
  const deleteGroup = (groupId) => {
    setGroups((entries) => entries.filter(({ id }) => id !== groupId));
    setChecklist((items) => {
      const restored = (task?.checklist || []).filter((item) => item.groupId === groupId
        && !items.some(({ id }) => id === item.id));
      return [...items, ...restored].map((item) => (
        item.groupId === groupId || task?.checklist?.some((original) => original.id === item.id && original.groupId === groupId)
          ? moveToChecklistGroup(item, '') : item
      ));
    });
  };
  const addChecklist = (title, groupId) => {
    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    setChecklist((items) => [...items, moveToChecklistGroup(makeChecklistItem(cleanTitle, actorId), groupId)]);
    if (!groupId) setChecklistTitle('');
    return true;
  };
  const updateChecklistDraft = (id, patch) => setChecklist((items) => items.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)));
  const moveChecklistItem = (index, offset) => {
    const targetIndex = index + offset;
    if (targetIndex < 0 || targetIndex >= checklist.length) return;
    const current = checklist[index];
    const target = checklist[targetIndex];
    if (!canManageChecklistItem(current) || !canManageChecklistItem(target)) return;
    setChecklist((items) => {
      const next = [...items];
      [next[index], next[targetIndex]] = [next[targetIndex], next[index]];
      return next;
    });
  };
  const updateCollaborators = (event) => {
    const nextCollaborators = Array.from(event.target.selectedOptions, (option) => option.value);
    setForm((previous) => ({ ...previous, collaborators: nextCollaborators }));
  };
  const toggleCollaborator = (employeeId) => {
    const nextCollaborators = form.collaborators.includes(String(employeeId))
      ? form.collaborators.filter((id) => String(id) !== String(employeeId))
      : [...form.collaborators, String(employeeId)];
    setForm((previous) => ({ ...previous, collaborators: nextCollaborators }));
  };
  // โหมด api: อัปโหลดขึ้น server ทันทีที่เลือก → แถวขึ้น "กำลังอัปโหลด…" แล้วได้ fileId (ดาวน์โหลดได้ทุกเครื่อง ไม่หายตอนรีเฟรช)
  // ปุ่มบันทึกรอจนอัปโหลดครบ · ไฟล์ที่อัปไม่ผ่านเอาแถวออก + บอกเหตุผล
  const uploadFiles = (files) => {
    const errors = [];
    for (const file of files) {
      const validation = attachmentService.validateFile(file);
      if (!validation.valid) { errors.push(`“${file.name}”: ${validation.error}`); continue; }
      const id = `attachment-${Date.now()}-${file.lastModified}-${file.name}`;
      const row = { id, name: file.name, type: file.type || 'application/octet-stream', size: file.size, category: 'ไฟล์', addedAt: new Date().toISOString(), uploading: true };
      setForm((previous) => ({ ...previous, attachments: [...previous.attachments, row] }));
      attachmentService.uploadAttachment(file)
        .then((uploaded) => setForm((previous) => ({
          ...previous,
          attachments: previous.attachments.map((item) => (item.id === id ? { ...row, fileId: uploaded.id, size: uploaded.size, type: uploaded.type, uploading: undefined } : item)),
        })))
        .catch((err) => {
          setForm((previous) => ({ ...previous, attachments: previous.attachments.filter((item) => item.id !== id) }));
          setError(`อัปโหลด “${file.name}” ไม่สำเร็จ: ${err.message}`);
        });
    }
    if (errors.length) setError(errors.join(' · '));
  };
  const addFiles = (event) => {
    if (isApiMode) {
      uploadFiles(Array.from(event.target.files || []));
      event.target.value = '';
      return;
    }
    const files = Array.from(event.target.files || []);
    const errors = [];
    const accepted = [];

    for (const file of files) {
      const validation = attachmentService.validateFile(file);
      if (!validation.valid) {
        errors.push(`“${file.name}”: ${validation.error}`);
        continue;
      }
      const existingIndex = form.attachments.findIndex((a) => a.name === file.name);
      if (existingIndex >= 0) {
        // Replace existing attachment content in place — same row, updated content/size/type.
        const existingId = form.attachments[existingIndex].id;
        attachmentService.setAttachmentContent(existingId, file);
        setForm((previous) => ({
          ...previous,
          attachments: previous.attachments.map((a) =>
            a.id === existingId
              ? { ...a, size: file.size, type: file.type || 'application/octet-stream', addedAt: new Date().toISOString() }
              : a
          ),
        }));
      } else {
        const id = `attachment-${Date.now()}-${file.lastModified}-${file.name}`;
        attachmentService.setAttachmentContent(id, file);
        accepted.push({
          id,
          name: file.name,
          type: file.type || 'application/octet-stream',
          size: file.size,
          category: 'ไฟล์',
          addedAt: new Date().toISOString(),
        });
      }
    }

    if (accepted.length) {
      setForm((previous) => ({ ...previous, attachments: [...previous.attachments, ...accepted] }));
    }
    if (errors.length) {
      setError(errors.join(' · '));
    }
    event.target.value = '';
  };
  const addQuickAttachment = (name) => {
    const id = `attachment-${Date.now()}-${name}`;
    // Quick "link" attachments are metadata-only legacy records — no URL, no content.
    attachmentService.markAttachmentUnavailable(id);
    setForm((previous) => ({
      ...previous,
      attachments: [...previous.attachments, {
        id,
        name,
        type: 'text/uri-list',
        size: 0,
        category: 'ลิงก์เอกสาร',
        addedAt: new Date().toISOString(),
      }],
    }));
  };

  const handleRemoveAttachment = (attachmentId) => {
    attachmentService.removeAttachmentContent(attachmentId);
    setForm((previous) => ({
      ...previous,
      attachments: previous.attachments.filter((item) => item.id !== attachmentId),
    }));
  };

  const handleDownloadAttachment = (attachmentId) => {
    const attachment = form.attachments.find((item) => item.id === attachmentId);
    if (attachmentService.isServerAttachment(attachment)) {
      attachmentService.downloadServerAttachment(attachment).catch((err) => setError(err.message));
      return;
    }
    attachmentService.downloadAttachment(attachmentId);
  };

  const handlePreviewAttachment = (attachmentId) => {
    const attachment = form.attachments.find((item) => item.id === attachmentId);
    if (attachmentService.isServerAttachment(attachment)) {
      const previewable = (String(attachment.type).startsWith('image/') && attachment.type !== 'image/svg+xml') || attachment.type === 'application/pdf';
      (previewable ? attachmentService.previewServerAttachment(attachment) : attachmentService.downloadServerAttachment(attachment))
        .catch((err) => setError(err.message));
      return;
    }
    const content = attachmentService.getAttachmentContent(attachmentId);
    const file = content?.file;
    if (!file) return;
    // Previewable types open inline; everything else falls back to download.
    if ((file.type.startsWith('image/') && file.type !== 'image/svg+xml') || file.type === 'application/pdf') {
      const url = attachmentService.getAttachmentObjectUrl(attachmentId);
      if (url) window.open(url, '_blank');
    } else {
      attachmentService.downloadAttachment(attachmentId);
    }
  };

  // Render one attachment row: name, category, size, preview/download (only when content exists),
  // unavailable badge for legacy metadata-only records, and a remove button.
  const renderAttachmentRow = (attachment) => {
    const onServer = attachmentService.isServerAttachment(attachment);
    const content = attachmentService.getAttachmentContent(attachment.id);
    const available = onServer || Boolean(content && content.status === 'available' && content.file);
    const sizeLabel = onServer || attachment.uploading
      ? attachmentService.formatFileSize(attachment.size || 0)
      : content ? attachmentService.formatFileSize(content.file ? content.file.size : attachment.size || 0) : '—';
    return (
      <div key={attachment.id}>
        <span style={{ minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{attachment.name}</span>
        <span>{attachment.category || 'ไฟล์'}</span>
        {sizeLabel !== '—' && <span className="workspace-attachment-size">{sizeLabel}</span>}
        {attachment.uploading ? (
          <span className="workspace-attachment-uploading" role="status">กำลังอัปโหลด…</span>
        ) : available ? (
          <div className="workspace-attachment-row-controls">
            <button type="button" aria-label={`ตัวอย่าง ${attachment.name}`} title="ตัวอย่างไฟล์" onClick={() => handlePreviewAttachment(attachment.id)}>ตัวอย่าง</button>
            <button type="button" aria-label={`ดาวน์โหลด ${attachment.name}`} title="ดาวน์โหลดไฟล์" onClick={() => handleDownloadAttachment(attachment.id)}>ดาวน์โหลด</button>
          </div>
        ) : (
          <span className="workspace-attachment-unavailable">ไม่มีเนื้อหา</span>
        )}
        <button type="button" aria-label={`ลบไฟล์ ${attachment.name}`} onClick={() => handleRemoveAttachment(attachment.id)}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
    );
  };
  // สร้างป้ายใหม่บรรทัดเดียว — สีวนตามจานสีอัตโนมัติ ไม่ต้องเลือกเอง แล้วติ๊กให้งานนี้ทันที
  const addLabel = async () => {
    const name = labelName.trim();
    if (!name) return;
    const label = await createLabel({ name, color: LABEL_PALETTE[labels.length % LABEL_PALETTE.length] });
    if (!label) return;
    setForm((previous) => ({ ...previous, labelIds: [...new Set([...previous.labelIds, String(label.id)])] }));
    setLabelName('');
  };
  const changeProject = (event) => {
    const nextProject = availableProjects.find((item) => String(item.id) === event.target.value);
    setProjectId(event.target.value);
    setForm((previous) => ({ ...previous, ...defaultPeopleFor(nextProject, actorId), collaborators: [] }));
  };
  // onSave คืน Promise ได้ (โหมด api รอ server สร้างงาน) — await ใช้ได้ทั้งสองโหมด
  const save = async (event) => {
    event.preventDefault();
    setError('');
    if (!project) return setError('กรุณาเลือกโปรเจกต์');
    if (!form.title.trim()) return setError('กรุณาระบุชื่องาน');
    if (!form.assigneeId || !members.some((person) => String(person.id) === String(form.assigneeId))) return setError('กรุณาเลือกผู้รับผิดชอบหลักจากสมาชิกโปรเจกต์');
    if (!form.reviewerId || !members.some((person) => String(person.id) === String(form.reviewerId))) return setError('กรุณากำหนดผู้ตรวจงานจากสมาชิกโปรเจกต์');
    if (!form.dueDate) return setError('กรุณากำหนดวันส่ง');
    if (startDate && form.dueDate < startDate) return setError('วันเริ่มต้องไม่อยู่หลังวันกำหนดส่ง');
    const collaboratorIds = [...new Set(form.collaborators.map(String).filter((id) => id !== String(form.assigneeId)))];
    if (form.attachments.some((item) => item.uploading)) return setError('รอให้อัปโหลดไฟล์เสร็จก่อนบันทึก');
    const values = {
      ...form,
      startDate,
      attachments: form.attachments.map(({ uploading, ...item }) => item),
      title: form.title.trim(),
      description: form.description.trim(),
      projectId: project.id,
      collaborators: collaboratorIds,
      labelIds: [...new Set(form.labelIds.map(String))],
      checklist: checklist.filter((item) => item.title.trim()).map((item) => ({ ...item, title: item.title.trim(), ownerId: item.ownerId || String(form.assigneeId) })),
      ...(canManageGroups && groups !== (task?.checklistGroups) && (groups.length || task?.checklistGroups) ? { checklistGroups: groups } : {}),
      progress: Number(task?.progress) || 0,
    };
    if (saving) return;
    setSaving(true);
    const result = await onSave(values);
    setSaving(false);
    if (!result) setError('บันทึกงานไม่สำเร็จ กรุณาตรวจสอบข้อมูลและลองอีกครั้ง');
  };

  const missingFields = [!form.title.trim() ? 'ชื่องาน' : null, !form.assigneeId ? 'ผู้รับผิดชอบหลัก' : null, !form.reviewerId ? 'ผู้ตรวจ' : null, !form.dueDate ? 'กำหนดส่ง' : null].filter(Boolean);
  const dateInvalid = Boolean(startDate && form.dueDate && form.dueDate < startDate);
  const uploadingFiles = form.attachments.some((item) => item.uploading);
  const cannotSave = missingFields.length > 0 || dateInvalid || uploadingFiles;
  const footerHint = uploadingFiles
    ? 'กำลังอัปโหลดไฟล์แนบ…'
    : dateInvalid
    ? 'แก้วันที่ให้ถูกต้องก่อนสร้างงาน'
    : missingFields.length
      ? `ยังต้องกรอก: ${missingFields.join(' · ')}`
      : 'พร้อมสร้างงาน · งานจะเริ่มที่สถานะ “ยังไม่เริ่ม”';
  const priorityColors = {
    low: ['#EEF2F7', '#475569', '#64748B'],
    medium: ['#E3ECFF', '#1B3A8A', '#2F5BD0'],
    high: ['#FFEBC8', '#7A3A06', '#B45309'],
    urgent: ['#FFE4E6', '#8A1030', '#BE123C'],
  };

  return (
    <Modal show onHide={onClose} centered size="lg" className={`mecha-form-modal project-workspace-modal${workspaceMode ? ' workspace-task-builder' : ''}`} backdropClassName="workspace-task-modal-backdrop">
      <Form onSubmit={save}>
        <Modal.Header className="workspace-task-modal-header">
          <span className="workspace-task-modal-icon" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="4" width="16" height="16" rx="3.5" /><path d="M12 8.5v7M8.5 12h7" /></svg></span>
          <div className="workspace-task-modal-heading">
            <Modal.Title>{task ? 'แก้ไขงาน' : 'เพิ่มงานใหม่'}</Modal.Title>
            <span>{task ? `แก้ไขงานใน “${project?.name || task.projectName}”` : `สร้างงานใน “${project?.name || 'โปรเจกต์'}” พร้อมกำหนดผู้รับผิดชอบ ผู้ตรวจ และเช็กลิสต์`}</span>
          </div>
          <button type="button" className="workspace-task-modal-close" aria-label="ปิดหน้าเพิ่มงาน" onClick={onClose}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
        </Modal.Header>
        <Modal.Body className="workspace-task-modal-body">
          {error && <Alert variant="danger" role="alert">{error}</Alert>}
          {!task && project?.status === 'done' && <Alert variant="warning" className="workspace-form-wide" data-testid="task-form-reopen-notice">โปรเจกต์นี้ปิดแล้ว — เพิ่มงานจะเปิดโปรเจกต์ใหม่เป็น “กำลังดำเนินการ” แล้วค่อยขอปิดใหม่เมื่องานครบ</Alert>}
          {!initialProject && !task && <Form.Group className="workspace-form-wide"><Form.Label htmlFor="workspace-task-project">โปรเจกต์ <span aria-hidden="true">*</span></Form.Label><Form.Select id="workspace-task-project" value={projectId} onChange={changeProject} required><option value="">เลือกโปรเจกต์</option>{availableProjects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</Form.Select></Form.Group>}
          {task && <div className="workspace-form-wide"><span className="workspace-field-label">โปรเจกต์</span><strong>{project?.name || task.projectName}</strong></div>}
          <div className="workspace-task-modal-columns">
            <div className="workspace-task-modal-column workspace-task-modal-left">
          <Form.Group className="workspace-modal-title-field"><Form.Label htmlFor="workspace-task-title">ชื่องาน <span aria-hidden="true">*</span></Form.Label><Form.Control id="workspace-task-title" value={form.title} onChange={set('title')} maxLength={200} placeholder="เช่น พัฒนาหน้าสรุปยอดผลิต" required /></Form.Group>
          <Form.Group className="workspace-modal-description-field"><Form.Label htmlFor="workspace-task-description">รายละเอียดงาน</Form.Label><Form.Control id="workspace-task-description" as="textarea" rows={4} value={form.description} onChange={set('description')} placeholder="อธิบายสิ่งที่ต้องทำ ขอบเขต และผลลัพธ์ที่คาดหวัง..." /></Form.Group>
              <section className="workspace-checklist-builder"><div className="workspace-task-section-heading"><span className="workspace-task-checklist-title"><span className="workspace-task-checklist-icon" aria-hidden="true"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#0F766E" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6h11M9 12h11M9 18h11" /><path d="M3.5 6l1.3 1.3L7 5M3.5 12l1.3 1.3L7 11M3.5 18l1.3 1.3L7 17" /></svg></span><span>เช็กลิสต์ <span className="workspace-task-checklist-count">· {checklist.length} รายการ</span></span></span>{checklist.length > 0 && <button type="button" className="workspace-task-checklist-clear" onClick={() => setChecklist((items) => items.filter((item) => !canManageChecklistItem(item) || needsUngrouping(item)))}>ล้างทั้งหมด</button>}</div><div className="workspace-checklist-template-actions">{Object.entries(CHECKLIST_TEMPLATES).map(([key, titles]) => <Button key={key} type="button" size="sm" variant="outline-secondary" onClick={() => setChecklist((items) => [...items, ...titles.filter((title) => !items.some((item) => item.title === title)).map((title) => moveToChecklistGroup(makeChecklistItem(title, actorId), groups[0]?.id))])}>{key === 'development' ? '+ พัฒนา' : key === 'testing' ? '+ ทดสอบ' : '+ เอกสาร'}</Button>)}</div>
              {checklist.length === 0 && !groups.length && <div className="workspace-task-checklist-empty">ยังไม่มีรายการ · พิมพ์ด้านล่างหรือเลือกเทมเพลต</div>}
              <ChecklistGroups groups={groups} items={checklist} onAdd={addChecklist}
                onCreate={canManageGroups ? (group) => {
                  if (!groups.length && !task?.checklistGroups?.length) {
                    setChecklist((items) => items.map((item) => item.groupId ? item : moveToChecklistGroup(item, group.id)));
                  }
                  setGroups((entries) => [...entries, group]);
                  return true;
                } : undefined}
                onRename={canManageGroups ? (id, title) => setGroups((entries) => entries.map((group) => group.id === id ? { ...group, title } : group)) : undefined}
                onReorder={canManageGroups ? (group, neighbor) => setGroups((entries) => swapChecklistEntries(entries, group, neighbor)) : undefined}
                onDelete={canManageGroups ? deleteGroup : undefined}
                renderItems={(entries) => <div className="workspace-checklist-builder-list">{entries.map((item, index) => <div className="workspace-checklist-builder-row" key={item.id}><span className="workspace-task-checklist-item-title">{item.title}</span><Form.Select size="sm" className="workspace-checklist-builder-owner" aria-label={`เจ้าของรายการ ${item.title}`} value={item.ownerId || ''} disabled={!canManageChecklistItem(item)} onChange={(event) => updateChecklistDraft(item.id, { ownerId: event.target.value })}><option value="">ผู้รับผิดชอบหลัก</option>{members.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}{item.ownerId && !members.some((person) => String(person.id) === String(item.ownerId)) && <option value={item.ownerId}>{item.ownerId}</option>}</Form.Select><Button type="button" aria-label={`เลื่อน ${item.title} ขึ้น`} disabled={index === 0 || !canManageChecklistItem(item) || !canManageChecklistItem(entries[index - 1])} onClick={() => moveChecklistItem(checklist.indexOf(item), checklist.indexOf(entries[index - 1]) - checklist.indexOf(item))}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg></Button><Button type="button" aria-label={`เลื่อน ${item.title} ลง`} disabled={index === entries.length - 1 || !canManageChecklistItem(item) || !canManageChecklistItem(entries[index + 1])} onClick={() => moveChecklistItem(checklist.indexOf(item), checklist.indexOf(entries[index + 1]) - checklist.indexOf(item))}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></Button><Button type="button" aria-label={`ลบ ${item.title}`} disabled={!canManageChecklistItem(item) || needsUngrouping(item)} onClick={() => setChecklist((items) => items.filter((entry) => entry.id !== item.id))}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 12.5h9l1-12.5" /></svg></Button></div>)}</div>} />
              {!groups.length && <div className="workspace-inline-form"><label className="workspace-visually-hidden" htmlFor="workspace-task-checklist-new">เพิ่มรายการเช็กลิสต์</label><Form.Control id="workspace-task-checklist-new" aria-label="รายการ Checklist ใหม่" value={checklistTitle} onChange={(event) => setChecklistTitle(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addChecklist(checklistTitle); } }} placeholder="พิมพ์รายการย่อย แล้วกด Enter หรือ + เพิ่ม" /><Button type="button" disabled={!checklistTitle.trim()} onClick={() => addChecklist(checklistTitle)}>+ เพิ่ม</Button></div>}
              <Form.Text>เจ้าของรายการเริ่มที่ผู้รับผิดชอบหลัก เลือกคนอื่นได้ · แต้มภาระงานแบ่งตามเจ้าของรายการ · ติ๊กเสร็จแล้วขึ้นไทม์ไลน์ตามวันที่ติ๊ก</Form.Text></section>
            </div>
            <div className="workspace-task-modal-column workspace-task-modal-right">
          <Form.Group className="workspace-modal-start-field"><Form.Label htmlFor="workspace-task-start">วันที่เริ่ม</Form.Label><Form.Control id="workspace-task-start" type="date" value={startDate} onChange={(event) => { setStartTouched(true); set('startDate')(event); }} /></Form.Group>
          <Form.Group className="workspace-modal-due-field"><Form.Label htmlFor="workspace-task-due">กำหนดส่ง <span aria-hidden="true">*</span></Form.Label><Form.Control id="workspace-task-due" type="date" value={form.dueDate} onChange={set('dueDate')} required /></Form.Group>
          <Form.Group className="workspace-modal-assignee-field"><Form.Label htmlFor="workspace-task-assignee">ผู้รับผิดชอบหลัก <span aria-hidden="true">*</span></Form.Label>{task ? <Form.Control id="workspace-task-assignee" value={members.find((person) => String(person.id) === String(form.assigneeId))?.name || form.assigneeId} readOnly /> : <Form.Select id="workspace-task-assignee" value={form.assigneeId} onChange={(event) => setForm((previous) => ({ ...previous, assigneeId: event.target.value, reviewerId: String(previous.reviewerId) === String(previous.assigneeId) ? event.target.value : previous.reviewerId, collaborators: previous.collaborators.filter((id) => String(id) !== event.target.value) }))} required disabled={!project}><option value="">เลือกสมาชิก</option>{members.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</Form.Select>}{task && <Form.Text>การเปลี่ยนผู้รับผิดชอบต้องระบุเหตุผลในรายละเอียดงาน</Form.Text>}</Form.Group>
          <Form.Group className="workspace-modal-reviewer-field"><Form.Label htmlFor="workspace-task-reviewer">ผู้ตรวจงาน <span aria-hidden="true">*</span></Form.Label><Form.Select id="workspace-task-reviewer" value={form.reviewerId} onChange={set('reviewerId')} required><option value="">เลือกผู้ตรวจ</option>{form.assigneeId && <option value={form.assigneeId}>ตรวจเอง (ผู้รับผิดชอบ)</option>}{reviewers.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</Form.Select>{selfReview && <Form.Text>งานนี้ตรวจเอง — กด “ทำเสร็จ” แล้วจบได้เลย ไม่ต้องรอใครตรวจ</Form.Text>}</Form.Group>
          <Form.Group className="workspace-modal-collaborator-field"><span className="workspace-reference-label">ผู้ร่วมงาน (เลือกได้หลายคน)</span><Form.Select id="workspace-task-collaborators" className="workspace-form-state-proxy" multiple value={form.collaborators} onChange={updateCollaborators} disabled={!project} aria-label="ผู้ร่วมงาน">{eligibleCollaborators.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</Form.Select><div className="workspace-task-collaborators">{eligibleCollaborators.map((person) => { const selected = form.collaborators.includes(String(person.id)); const initials = person.name.split(' ').map((part) => part[0]).join('').slice(0, 2); const colors = [['#DBEAFE', '#1E3A8A'], ['#D5F5E3', '#14532D'], ['#FEE9B8', '#78350F'], ['#FBD5E6', '#831843']][members.indexOf(person) % 4]; return <button key={person.id} type="button" aria-pressed={selected} className={selected ? 'is-selected' : ''} style={{ borderColor: selected ? '#2F5BD0' : '#CBD5E1', background: selected ? '#E3ECFF' : '#fff' }} onClick={() => toggleCollaborator(person.id)}><span style={{ background: colors[0], color: colors[1] }}>{initials}</span>{person.name.split(' ')[0]}</button>; })}{eligibleCollaborators.length === 0 && <span>เลือกผู้รับผิดชอบหลักก่อน</span>}</div></Form.Group>
          <Form.Group className="workspace-modal-size-field"><span id="workspace-task-size-label" className="workspace-reference-label">ขนาดงาน</span><div role="group" aria-labelledby="workspace-task-size-label" className="workspace-task-priorities workspace-task-sizes">{Object.keys(TASK_SIZE_LABELS).map((key) => { const selected = form.size === key; return <button key={key} type="button" aria-pressed={selected} className={selected ? 'is-selected' : ''} title={TASK_SIZE_HINTS[key]} style={{ borderColor: selected ? '#2F5BD0' : '#CBD5E1', background: selected ? '#E3ECFF' : '#fff', color: selected ? '#1B3A8A' : '#0F172A' }} onClick={() => setForm((previous) => ({ ...previous, size: key }))}><span>{TASK_SIZE_LABELS[key]}</span><small>{TASK_SIZE_HINTS[key]}</small></button>; })}</div></Form.Group>
          <Form.Group className="workspace-modal-priority-field"><span id="workspace-task-priority-label" className="workspace-reference-label">ระดับความสำคัญ</span><Form.Select id="workspace-task-priority" className="workspace-form-state-proxy" value={form.priority} onChange={set('priority')} aria-labelledby="workspace-task-priority-label"><option value="low">ต่ำ</option><option value="medium">ปกติ</option><option value="high">สูง</option><option value="urgent">เร่งด่วน</option></Form.Select><div role="group" aria-labelledby="workspace-task-priority-label" className="workspace-task-priorities">{PRIORITIES.map((option) => { const selected = form.priority === option.value; const [background, color, border] = priorityColors[option.value]; return <button key={option.value} type="button" aria-pressed={selected} className={selected ? 'is-selected' : ''} style={{ borderColor: selected ? border : '#CBD5E1', background: selected ? background : '#fff', color: selected ? color : '#0F172A' }} onClick={() => setForm((previous) => ({ ...previous, priority: option.value }))}>{option.label}</button>; })}</div></Form.Group>
          <details className="workspace-task-more" open={hasExtras || undefined}>
            <summary>ตัวเลือกเพิ่มเติม <span>หมวดหมู่ · ประโยชน์ · ป้าย · ไฟล์แนบ</span></summary>
            <div className="workspace-task-more-body">
          <Form.Group className="workspace-modal-category-field"><Form.Label htmlFor="workspace-task-category">หมวดหมู่งาน</Form.Label><Form.Control id="workspace-task-category" value={form.category} onChange={set('category')} maxLength={80} /></Form.Group>
          <Form.Group className="workspace-modal-benefit-field"><Form.Label htmlFor="workspace-task-benefit">รายละเอียดประโยชน์ที่คาดหวัง</Form.Label><Form.Control id="workspace-task-benefit" as="textarea" rows={2} value={form.benefitDetails} onChange={set('benefitDetails')} placeholder="กรอกเมื่อ Task นี้มีประโยชน์หรือผลลัพธ์ที่ต้องติดตาม" /></Form.Group>
          <section className="workspace-task-labels-reference">
            <span className="workspace-task-reference-panel-title">ป้ายกำกับ</span>
            <div className="workspace-task-label-picks">{labels.map((label) => { const selected = form.labelIds.includes(String(label.id)); return <span className="workspace-task-label-pick" key={label.id} style={{ borderColor: selected ? label.color : '#CBD5E1', background: selected ? `${label.color}26` : '#fff' }}><button type="button" aria-pressed={selected} onClick={() => setForm((previous) => ({ ...previous, labelIds: selected ? previous.labelIds.filter((id) => String(id) !== String(label.id)) : [...new Set([...previous.labelIds, String(label.id)])] }))}><span style={{ background: label.color }} />{label.name}</button></span>; })}{labels.length === 0 && <span className="text-muted small">ยังไม่มีป้าย</span>}</div>
            <div className="workspace-task-label-editor-row"><label className="workspace-visually-hidden" htmlFor="workspace-task-label-name">ชื่อป้ายใหม่</label><Form.Control id="workspace-task-label-name" aria-label="ชื่อป้าย" value={labelName} onChange={(event) => setLabelName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addLabel(); } }} placeholder="สร้างป้ายใหม่..." /><Button type="button" disabled={!labelName.trim()} onClick={addLabel}>สร้างป้าย</Button></div>
          </section>
          <section className="workspace-form-wide workspace-task-attachments"><h3>ไฟล์แนบ</h3><div className="workspace-task-attachment-quick"><button type="button" onClick={() => addQuickAttachment('Production Plan')}>+ Production Plan</button><button type="button" onClick={() => addQuickAttachment('E-SOP')}>+ E-SOP</button></div><label className="workspace-visually-hidden" htmlFor="workspace-task-attachments">เลือกไฟล์แนบ</label><Form.Control id="workspace-task-attachments" type="file" multiple onChange={addFiles} /><div className="workspace-task-attachment-items">{form.attachments.map(renderAttachmentRow)}</div>{form.attachments.length > 0 && isApiMode && <div className="workspace-attachment-note">ไฟล์ที่แนบเก็บบน server — สมาชิกที่เห็นโปรเจกต์นี้ดาวน์โหลดได้ · ไม่เกิน 10 MB ต่อไฟล์</div>}{form.attachments.length > 0 && !isApiMode && <div className="workspace-attachment-note"><strong>หมายเหตุ</strong> ไฟล์ที่เลือกใหม่จะคงอยู่เฉพาะในเซสชันนี้เท่านั้น (ไม่บันทึกลงเซิร์ฟเวอร์) เมื่อรีเฟรชหน้าหรือปิดแท็บ ไฟล์จะไม่สามารถเปิดหรือดาวน์โหลดได้อีก ส่วนไฟล์แนบเก่าที่เป็นเฉพาะข้อมูลชื่อไฟล์จะไม่มีเนื้อหาให้เปิดหรือดาวน์โหลด</div>}</section>
            </div>
          </details>
            </div>
          </div>
        </Modal.Body>
        <Modal.Footer className="workspace-task-modal-footer"><span>{footerHint}</span><Button type="button" variant="outline-secondary" onClick={onClose}>ยกเลิก</Button><Button type="submit" disabled={cannotSave}>{task ? 'บันทึกงาน' : 'สร้างงาน'}</Button></Modal.Footer>
      </Form>
    </Modal>
  );
}
