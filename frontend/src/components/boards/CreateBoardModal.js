// frontend/src/components/boards/CreateBoardModal.js — Modal สร้างบอร์ดใหม่ที่ใช้ร่วมกันระหว่าง BoardsOverview และ ProjectBoardsPanel
import { useEffect, useState } from 'react';
import { Button, Form } from 'react-bootstrap';
import { boardsOnServer, createBlankBoard, createBoardAnywhere, normalizeProjectId } from '../../utils/boardStore';
import '../../styles/boards.css';

export default function CreateBoardModal({
  show,
  onClose,
  onCreated,
  actorId,
  visibleProjects = [],
  initialProjectId = '',
  initialProjectLocked = false,
  initialStaleProjectId = '',
}) {
  const [title, setTitle] = useState('');
  const [visibility, setVisibility] = useState('private');
  const [projectId, setProjectId] = useState(initialProjectId ? String(initialProjectId) : '');
  const [projectLocked, setProjectLocked] = useState(initialProjectLocked);
  const [staleProjectId, setStaleProjectId] = useState(initialStaleProjectId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!show) return;
    setError('');
    setTitle('');
    setVisibility('private');
    setProjectId(initialProjectId ? String(initialProjectId) : '');
    setProjectLocked(Boolean(initialProjectLocked));
    setStaleProjectId(initialStaleProjectId || '');
  }, [show, initialProjectId, initialProjectLocked, initialStaleProjectId]);

  if (!show) return null;

  const lockedProject = projectId
    ? visibleProjects.find((p) => String(p.id) === String(projectId))
    : null;

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (saving) return;
    const resolvedProjectId = normalizeProjectId(projectId);
    const created = createBlankBoard({
      title: title.trim() || 'บอร์ดใหม่',
      ownerId: actorId,
      visibility,
      projectId: resolvedProjectId,
    });
    setSaving(true);
    const result = await createBoardAnywhere(created);
    setSaving(false);
    if (!result.ok) { setError(`สร้างบอร์ดไม่สำเร็จ${result.error ? `: ${result.error}` : ' กรุณาลองอีกครั้ง'}`); return; }
    onCreated(created, result.boards);
  };

  return (
    <div className="boards-modal-overlay" onClick={onClose} data-testid="boards-create-modal">
      <div className="boards-modal" onClick={(e) => e.stopPropagation()}>
        <h3 className="boards-modal-title">สร้างบอร์ดใหม่</h3>
        <form onSubmit={handleSubmit} className="boards-modal-form">
          {!boardsOnServer && <p className="board-share-local-note">การตั้งค่าสาธารณะและผู้ร่วมงานใช้ได้เฉพาะข้อมูลบอร์ดในเบราว์เซอร์นี้ ไม่ซิงก์ข้ามบัญชี อุปกรณ์ หรือเบราว์เซอร์ และไม่เปิดเผยบนอินเทอร์เน็ต</p>}
          <label className="boards-modal-label">ชื่อบอร์ด</label>
          <Form.Control
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="เช่น Sprint Planning"
            data-testid="boards-create-title"
            autoFocus
          />
          <label className="boards-modal-label">การมองเห็น</label>
          <Form.Select value={visibility} onChange={(e) => setVisibility(e.target.value)} data-testid="boards-create-visibility">
            <option value="private">ส่วนตัว</option>
            <option value="public">สาธารณะ</option>
          </Form.Select>
          <label className="boards-modal-label">เชื่อมโยงโปรเจกต์ (ไม่บังคับ)</label>
          {projectLocked && lockedProject ? (
            <div className="d-flex align-items-center justify-content-between gap-2" data-testid="boards-create-project-locked">
              <span className="fw-semibold">{lockedProject.name}</span>
              <Button
                type="button"
                variant="link"
                size="sm"
                className="p-0"
                onClick={() => setProjectLocked(false)}
                data-testid="boards-create-project-change"
              >
                เปลี่ยน
              </Button>
            </div>
          ) : (
            <Form.Select
              value={projectId}
              onChange={(e) => { setProjectId(e.target.value); setStaleProjectId(''); }}
              data-testid="boards-create-project"
            >
              <option value="">ไม่เชื่อมโยง</option>
              {visibleProjects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </Form.Select>
          )}
          {staleProjectId && (
            <p className="text-muted small mb-0" role="status" data-testid="boards-create-stale-project">
              โปรเจกต์ #{staleProjectId} ไม่พร้อมใช้งาน — เลือกโปรเจกต์ใหม่ หรือสร้างเป็นบอร์ดเดี่ยว
            </p>
          )}
          {error && <p className="text-danger small mb-0" role="alert">{error}</p>}
          <div className="boards-modal-actions">
            <Button variant="light" type="button" onClick={onClose}>ยกเลิก</Button>
            <Button variant="primary" type="submit" data-testid="boards-create-submit" disabled={saving}>{saving ? 'กำลังสร้าง…' : 'สร้างและเปิด'}</Button>
          </div>
        </form>
      </div>
    </div>
  );
}
