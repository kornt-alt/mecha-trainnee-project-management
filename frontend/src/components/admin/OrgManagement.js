// frontend/src/components/admin/OrgManagement.js — หน้าโครงองค์กร (ADMIN): เพิ่ม / เปลี่ยนชื่อ / ลบ Division → Section → ทีม
//
// ข้อมูลและกฎอยู่ที่ MockDataContext (saveOrgItem / deleteOrgItem — โหมด api ยิง backend/routes/org.js · mock ใช้ utils/orgRules.js)
// Section ที่สร้างที่นี่คือรายการที่หน้าสมัครใช้งาน / ฟอร์มผู้ใช้ / ฟอร์มโปรเจกต์ให้เลือก · ลบได้เฉพาะของที่ไม่มีอะไรอ้างถึงแล้ว
import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Modal } from 'react-bootstrap';
import { useMockData } from '../../context/MockDataContext';
import { orgOf } from '../../utils/access';
import './orgManagement.css';

// ช่องพิมพ์ชื่อในบรรทัด — Enter บันทึก · Esc ยกเลิก · ปุ่มบันทึกรอผล (กันกดซ้ำ)
function InlineName({ initial = '', placeholder, saveLabel = 'บันทึก', onSave, onCancel, label }) {
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  const ref = useRef(null);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const save = async () => {
    if (saving) return;
    setSaving(true);
    const done = await onSave(value);
    setSaving(false);
    if (!done) ref.current?.focus();
  };
  return (
    <span className="org-inline">
      <input
        ref={ref}
        className="form-control form-control-sm"
        value={value}
        maxLength={100}
        placeholder={placeholder}
        aria-label={label}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') { event.preventDefault(); save(); }
          if (event.key === 'Escape') { event.preventDefault(); onCancel(); }
        }}
      />
      <Button size="sm" onClick={save} disabled={saving}>{saveLabel}</Button>
      <Button size="sm" variant="outline-secondary" onClick={onCancel}>ยกเลิก</Button>
    </span>
  );
}

// ปุ่มแก้ / ลบ ของแต่ละรายการ
function RowActions({ name, onEdit, onDelete }) {
  return (
    <span className="org-actions">
      <Button size="sm" variant="link" onClick={onEdit} aria-label={`เปลี่ยนชื่อ ${name}`}>เปลี่ยนชื่อ</Button>
      <Button size="sm" variant="link" className="text-danger" onClick={onDelete} aria-label={`ลบ ${name}`}>ลบ</Button>
    </span>
  );
}

const KIND_LABEL = { divisions: 'Division', sections: 'Section', teams: 'ทีม' };

export default function OrgManagement() {
  const { org, employees, saveOrgItem, deleteOrgItem } = useMockData();
  // editing = { kind, id } (เปลี่ยนชื่อ) หรือ { kind, parentId } (เพิ่มใหม่ใต้ parent) — เปิดได้ทีละช่อง
  const [editing, setEditing] = useState(null);
  const [confirm, setConfirm] = useState(null); // { kind, item }
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const isEditing = (kind, id) => editing && editing.kind === kind && editing.id === id;
  const isAdding = (kind, parentId) => editing && editing.kind === kind && !editing.id && editing.parentId === parentId;
  const open = (next) => { setError(''); setMessage(''); setEditing(next); };

  const save = async (kind, values, doneMessage) => {
    const result = await saveOrgItem(kind, values);
    if (result.error) { setError(result.error); return false; }
    setError('');
    setMessage(doneMessage);
    setEditing(null);
    return true;
  };

  const remove = async () => {
    const { kind, item } = confirm;
    const result = await deleteOrgItem(kind, item.id);
    setConfirm(null);
    if (result.error) { setError(result.error); return; }
    setMessage(`ลบ ${KIND_LABEL[kind]} “${item.name}” แล้ว`);
  };

  // จำนวนคนในแต่ละ Section (สังกัดหลัก + สังกัดเพิ่ม + ผ่านทีม) — ไว้ให้เห็นก่อนลบ
  const peopleIn = (sectionId) => employees.filter((person) => person.isActive !== false && orgOf(person, org).sectionIds.includes(String(sectionId))).length;

  const nameEditor = (kind, item) => (
    <InlineName
      label={`ชื่อ ${KIND_LABEL[kind]}`}
      initial={item.name}
      onSave={(name) => save(kind, { id: item.id, name }, `เปลี่ยนชื่อเป็น “${name.trim()}” แล้ว`)}
      onCancel={() => setEditing(null)}
    />
  );

  return (
    <div className="org-admin-page">
      <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-3">
        <div>
          <h1 className="page-title mb-1">โครงองค์กร</h1>
          <p className="text-muted small mb-0">Division → Section → ทีม · Section คือรายการที่ผู้สมัครใช้งานเลือก และใช้คิดสิทธิ์การเห็นโปรเจกต์ของ Management</p>
        </div>
        {!isAdding('divisions', null) && <Button onClick={() => open({ kind: 'divisions', parentId: null })}>+ เพิ่ม Division</Button>}
      </div>

      {message && <Alert variant="success" className="py-2" onClose={() => setMessage('')} dismissible>{message}</Alert>}
      {error && <Alert variant="danger" className="py-2" role="alert" onClose={() => setError('')} dismissible>{error}</Alert>}

      {isAdding('divisions', null) && (
        <Card className="border-0 shadow-sm mb-3"><Card.Body>
          <InlineName
            label="ชื่อ Division ใหม่"
            placeholder="ชื่อ Division เช่น Engineering"
            saveLabel="เพิ่ม"
            onSave={(name) => save('divisions', { name }, `เพิ่ม Division “${name.trim()}” แล้ว`)}
            onCancel={() => setEditing(null)}
          />
        </Card.Body></Card>
      )}

      {org.divisions.length === 0 && !isAdding('divisions', null) && (
        <Card className="border-0 shadow-sm org-empty"><Card.Body>
          <h2 className="h6 fw-bold mb-1">ยังไม่มีโครงองค์กร</h2>
          <p className="text-muted small mb-0">
            เริ่มจาก <strong>เพิ่ม Division</strong> แล้วเพิ่ม Section ข้างใต้ — หน้าสมัครใช้งานต้องมี Section อย่างน้อย 1 รายการถึงจะสมัครได้
            และการอนุมัติ / แก้ผู้ใช้ต้องเลือก Section ให้ทุกคน
          </p>
        </Card.Body></Card>
      )}

      {org.divisions.map((division) => {
        const sections = org.sections.filter((section) => String(section.divisionId) === String(division.id));
        return (
          <Card key={division.id} className="border-0 shadow-sm mb-3 org-division" data-org-id={division.id}>
            <Card.Body>
              <div className="org-row org-division-head">
                {isEditing('divisions', division.id) ? nameEditor('divisions', division) : (
                  <>
                    <h2 className="h6 fw-bold mb-0">{division.name} <span className="text-muted fw-normal small">· {sections.length} Section</span></h2>
                    <RowActions name={division.name} onEdit={() => open({ kind: 'divisions', id: division.id })} onDelete={() => setConfirm({ kind: 'divisions', item: division })} />
                  </>
                )}
              </div>

              <ul className="org-sections">
                {sections.map((section) => {
                  const teams = org.teams.filter((team) => String(team.sectionId) === String(section.id));
                  return (
                    <li key={section.id} data-org-id={section.id}>
                      <div className="org-row">
                        {isEditing('sections', section.id) ? nameEditor('sections', section) : (
                          <>
                            <span className="org-name"><strong>{section.name}</strong> <small className="text-muted">· {peopleIn(section.id)} คน · {teams.length} ทีม</small></span>
                            <RowActions name={section.name} onEdit={() => open({ kind: 'sections', id: section.id })} onDelete={() => setConfirm({ kind: 'sections', item: section })} />
                          </>
                        )}
                      </div>
                      <div className="org-teams">
                        {teams.map((team) => (
                          <span key={team.id} className="org-team" data-org-id={team.id}>
                            {isEditing('teams', team.id) ? nameEditor('teams', team) : (
                              <>
                                <span>ทีม {team.name} <small className="text-muted">({(team.memberEmployeeIds || []).length})</small></span>
                                <RowActions name={`ทีม ${team.name}`} onEdit={() => open({ kind: 'teams', id: team.id })} onDelete={() => setConfirm({ kind: 'teams', item: team })} />
                              </>
                            )}
                          </span>
                        ))}
                        {isAdding('teams', section.id) ? (
                          <InlineName
                            label={`ชื่อทีมใหม่ใน ${section.name}`}
                            placeholder="ชื่อทีม"
                            saveLabel="เพิ่ม"
                            onSave={(name) => save('teams', { name, sectionId: section.id }, `เพิ่มทีม “${name.trim()}” แล้ว`)}
                            onCancel={() => setEditing(null)}
                          />
                        ) : (
                          <Button size="sm" variant="link" className="org-add" onClick={() => open({ kind: 'teams', parentId: section.id })}>+ ทีม</Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>

              {isAdding('sections', division.id) ? (
                <InlineName
                  label={`ชื่อ Section ใหม่ใน ${division.name}`}
                  placeholder="ชื่อ Section เช่น PRODUCTION ENGINEER"
                  saveLabel="เพิ่ม"
                  onSave={(name) => save('sections', { name, divisionId: division.id }, `เพิ่ม Section “${name.trim()}” แล้ว`)}
                  onCancel={() => setEditing(null)}
                />
              ) : (
                <Button size="sm" variant="outline-primary" onClick={() => open({ kind: 'sections', parentId: division.id })}>+ เพิ่ม Section</Button>
              )}
            </Card.Body>
          </Card>
        );
      })}

      {confirm && (
        <Modal show onHide={() => setConfirm(null)} centered aria-labelledby="org-delete-title">
          <Modal.Header closeButton>
            <Modal.Title id="org-delete-title" className="fs-5 fw-bold">ลบ {KIND_LABEL[confirm.kind]} “{confirm.item.name}”?</Modal.Title>
          </Modal.Header>
          <Modal.Body>
            {confirm.kind === 'teams'
              ? 'สมาชิกทีมจะหลุดจากทีมนี้ (บัญชีผู้ใช้ไม่ถูกลบ)'
              : `ลบได้เฉพาะเมื่อไม่มี${confirm.kind === 'divisions' ? ' Section ข้างใต้' : 'ทีม ผู้ใช้ หรือโปรเจกต์'}อ้างถึงแล้ว`}
          </Modal.Body>
          <Modal.Footer>
            <Button variant="outline-secondary" onClick={() => setConfirm(null)}>ยกเลิก</Button>
            <Button variant="danger" onClick={remove}>ลบ</Button>
          </Modal.Footer>
        </Modal>
      )}
    </div>
  );
}
