// Shared group headings and destination controls for the task checklist.
import { useId, useState } from 'react';
import { Button, Form } from 'react-bootstrap';

export function moveToChecklistGroup(item, groupId) {
  const { groupId: previousGroup, ...entry } = item;
  return groupId ? { ...entry, groupId } : entry;
}

export function ChecklistDestination({ groups, value, onChange, label }) {
  if (!groups.length) return null;
  return <Form.Select size="sm" aria-label={label} value={groups.some(({ id }) => id === value) ? value : ''} onChange={(event) => onChange(event.target.value)}>
    <option value="">เช็กลิสต์ทั่วไป</option>
    {groups.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
  </Form.Select>;
}

export function swapChecklistEntries(items, first, second) {
  const next = [...items];
  const a = next.indexOf(first);
  const b = next.indexOf(second);
  if (a < 0 || b < 0) return items;
  [next[a], next[b]] = [next[b], next[a]];
  return next;
}

function ChecklistSection({ title, entries, children, controls }) {
  const [expanded, setExpanded] = useState(true);
  const contentId = useId();
  const completed = entries.filter((item) => item.completed).length;
  return <section className="workspace-checklist-group" aria-label={title}>
    <div className="workspace-checklist-group-heading">
      <h3><button type="button" className="workspace-checklist-toggle" aria-expanded={expanded} aria-controls={contentId}
        onClick={() => setExpanded(!expanded)}>
        <span aria-hidden="true">{expanded ? '▾' : '▸'}</span>
        <span>{title}</span><span>{completed}/{entries.length}</span>
      </button></h3>
      {controls}
    </div>
    <div id={contentId} hidden={!expanded}>{children}</div>
  </section>;
}

function GroupControls({ group, onRename, onDelete, onMove, previous, next }) {
  const [title, setTitle] = useState(group.title);
  return <div className="workspace-checklist-group-controls">
    <Form.Control size="sm" aria-label={`ชื่อกลุ่ม ${group.title}`} value={title} onChange={(event) => setTitle(event.target.value)} />
    <Button size="sm" type="button" variant="outline-secondary" disabled={!title.trim() || title.trim() === group.title} onClick={() => onRename(group.id, title.trim())}>เปลี่ยนชื่อ</Button>
    <Button size="sm" type="button" variant="outline-danger" title="ย้ายรายการในกลุ่มไปยังเช็กลิสต์ทั่วไป" onClick={() => onDelete(group.id)}>ลบกลุ่ม</Button>
    <ChecklistOrderButtons label={`กลุ่ม ${group.title}`} previous={previous} next={next} onMove={(neighbor) => onMove(group, neighbor)} />
  </div>;
}

export function ChecklistOrderButtons({ label, previous, next, onMove }) {
  return <>
    <Button size="sm" type="button" variant="outline-secondary" aria-label={`เลื่อน ${label} ขึ้น`} disabled={!previous} onClick={() => onMove(previous)}>↑</Button>
    <Button size="sm" type="button" variant="outline-secondary" aria-label={`เลื่อน ${label} ลง`} disabled={!next} onClick={() => onMove(next)}>↓</Button>
  </>;
}

export function ChecklistGroups({ groups, items, renderItems, onCreate, onRename, onDelete, onReorder }) {
  const [title, setTitle] = useState('');
  const general = items.filter((item) => !groups.some(({ id }) => id === item.groupId));
  return <>
    {groups.map((group, index) => {
      const entries = items.filter((item) => item.groupId === group.id);
      return <ChecklistSection key={group.id} title={group.title} entries={entries} controls={onRename && <GroupControls
        key={group.title} group={group} onRename={onRename} onDelete={onDelete} onMove={onReorder}
        previous={groups[index - 1]} next={groups[index + 1]} />}>
        {entries.length ? renderItems(entries) : <p className="workspace-muted-copy">ยังไม่มีรายการในกลุ่ม</p>}
      </ChecklistSection>;
    })}
    {(groups.length > 0 || general.length > 0) && <ChecklistSection title="เช็กลิสต์ทั่วไป" entries={general}>
      {general.length ? renderItems(general) : <p className="workspace-muted-copy">ยังไม่มีรายการทั่วไป</p>}
    </ChecklistSection>}
    {onCreate && <div className="workspace-checklist-group-controls">
      <Form.Control size="sm" aria-label="ชื่อกลุ่มเช็กลิสต์ใหม่" value={title} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }} onChange={(event) => setTitle(event.target.value)} />
      <Button size="sm" type="button" variant="outline-secondary" disabled={!title.trim()} onClick={() => {
        if (onCreate({ id: `group-${Date.now()}-${Math.random().toString(36).slice(2)}`, title: title.trim() })) setTitle('');
      }}>เพิ่มกลุ่ม</Button>
    </div>}
  </>;
}
