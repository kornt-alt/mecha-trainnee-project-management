// Shared group headings and destination controls for the task checklist.
import { useId, useState } from 'react';
import { Button, Form } from 'react-bootstrap';
import { ChevronDown, ChevronRight, ChevronUp, Pencil, Plus, Trash2 } from '../common/Icons';

export function moveToChecklistGroup(item, groupId) {
  const { groupId: previousGroup, ...entry } = item;
  return groupId ? { ...entry, groupId } : entry;
}

export function swapChecklistEntries(items, first, second) {
  const next = [...items];
  const a = next.indexOf(first);
  const b = next.indexOf(second);
  if (a < 0 || b < 0) return items;
  [next[a], next[b]] = [next[b], next[a]];
  return next;
}

function ChecklistSection({ title, entries, children, controls, number }) {
  const [expanded, setExpanded] = useState(true);
  const contentId = useId();
  const completed = entries.filter((item) => item.completed).length;
  return <section className="workspace-checklist-group" aria-label={title}>
    <div className="workspace-checklist-group-heading">
      <h3><button type="button" className="workspace-checklist-toggle" aria-expanded={expanded} aria-controls={contentId}
        onClick={() => setExpanded(!expanded)}>
        {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        <span>{number && <b aria-hidden="true">{number}. </b>}{title}</span><span>{completed}/{entries.length}</span>
      </button></h3>
      {controls}
    </div>
    <div id={contentId} hidden={!expanded}>{children}</div>
  </section>;
}

function GroupEditor({ label, initial = '', onSave, onCancel }) {
  const [title, setTitle] = useState(initial);
  const save = () => { if (title.trim() && title.trim() !== initial) onSave(title.trim()); };
  return <div className="workspace-checklist-edit">
    <Form.Control autoFocus size="sm" aria-label={label} value={title} onChange={(event) => setTitle(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') { event.preventDefault(); save(); }
        if (event.key === 'Escape') { event.stopPropagation(); onCancel(); }
      }} />
    <Button size="sm" type="button" disabled={!title.trim() || title.trim() === initial} onClick={save}>บันทึก</Button>
    <Button size="sm" type="button" variant="outline-secondary" onClick={onCancel}>ยกเลิก</Button>
  </div>;
}

function GroupControls({ group, onRename, onDelete, onMove, previous, next }) {
  const [editing, setEditing] = useState(false);
  if (editing) return <GroupEditor label={`ชื่อกลุ่ม ${group.title}`} initial={group.title}
    onCancel={() => setEditing(false)} onSave={(title) => { if (onRename(group.id, title) !== null) setEditing(false); }} />;
  return <div className="workspace-checklist-actions">
    <ChecklistOrderButtons label={`กลุ่ม ${group.title}`} previous={previous} next={next} onMove={(neighbor) => onMove(group, neighbor)} />
    <Button type="button" variant="link" aria-label="เปลี่ยนชื่อกลุ่ม" onClick={() => setEditing(true)}><Pencil size={16} /></Button>
    <Button type="button" variant="link" className="text-danger" aria-label="ลบกลุ่ม" title="ลบเฉพาะกลุ่ม รายการจะยังอยู่" onClick={() => onDelete(group.id)}><Trash2 size={16} /></Button>
  </div>;
}

export function ChecklistOrderButtons({ label, previous, next, onMove }) {
  return <>
    <Button size="sm" type="button" variant="link" aria-label={`เลื่อน ${label} ขึ้น`} disabled={!previous} onClick={() => onMove(previous)}><ChevronUp size={16} /></Button>
    <Button size="sm" type="button" variant="link" aria-label={`เลื่อน ${label} ลง`} disabled={!next} onClick={() => onMove(next)}><ChevronDown size={16} /></Button>
  </>;
}

export function ChecklistGroups({ groups, items, renderItems, onAdd, onCreate, onRename, onDelete, onReorder }) {
  const [creating, setCreating] = useState(false);
  const general = items.filter((item) => !groups.some(({ id }) => id === item.groupId));
  return <>
    {groups.map((group, index) => {
      const entries = items.filter((item) => item.groupId === group.id || (index === 0 && general.includes(item)));
      return <ChecklistSection key={group.id} title={group.title} entries={entries} number={index + 1} controls={onRename && <GroupControls
        key={group.title} group={group} onRename={onRename} onDelete={onDelete} onMove={onReorder}
        previous={groups[index - 1]} next={groups[index + 1]} />}>
        {entries.length ? renderItems(entries) : <p className="workspace-muted-copy">ยังไม่มีรายการในกลุ่ม</p>}
        {onAdd && <ChecklistComposer onAdd={(title) => onAdd(title, group.id)} />}
      </ChecklistSection>;
    })}
    {!groups.length && general.length > 0 && renderItems(general)}
    {onCreate && (creating
      ? <GroupEditor label="ชื่อกลุ่มเช็กลิสต์ใหม่" onCancel={() => setCreating(false)} onSave={(title) => {
        if (onCreate({ id: `group-${Date.now()}-${Math.random().toString(36).slice(2)}`, title })) setCreating(false);
      }} />
      : <Button className="workspace-checklist-add-group" size="sm" type="button" variant="link" onClick={() => setCreating(true)}><Plus size={16} /> เพิ่มหัวข้อใหม่ (กลุ่มเช็กลิสต์)</Button>)}
  </>;
}

function ChecklistComposer({ onAdd }) {
  const [draft, setDraft] = useState('');
  const add = () => { if (draft.trim() && onAdd(draft.trim())) setDraft(''); };
  return <div className="workspace-inline-form workspace-checklist-group-controls">
    <Form.Control aria-label="เพิ่มรายการในกลุ่ม" placeholder="เพิ่มรายการย่อย..." value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); add(); } }} />
    <Button type="button" disabled={!draft.trim()} onClick={add}>+ เพิ่ม</Button>
  </div>;
}
