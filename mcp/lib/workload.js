// mcp/lib/workload.js — สรุปภาระงานต่อคนสำหรับ tool workload_summary (pure)
//
// ⚠️ สูตรย่อจาก frontend/src/utils/workload.js memberWorkloadSummary — แก้เกณฑ์ที่นั่นต้องแก้ที่นี่ด้วย (สองไฟล์ห่างกันได้)
//   แต้มขนาด small 1 / medium 3 / large 8 × ส่วนเช็กลิสต์ที่ยังไม่ติ๊ก · ร่วมทำ ½ · รอเขาตรวจ ¼ · เลยกำหนด / ภายใน 7 วัน
//   งานมีเช็กลิสต์: แต้ม ÷ จำนวนข้อ นับให้เจ้าของรายการ (ownerId → createdBy → ผู้รับผิดชอบ) ของข้อที่ยังไม่ติ๊ก แทนกฎร่วมทำ ½
//   ระดับ: over (≥ 2 เท่าค่ากลาง และ ≥ 8 แต้ม หรือเลยกำหนดรวม ≥ 8) · heavy (≥ 1.5 เท่า และ ≥ 5 หรือมีงานเลยกำหนด) · free (0 แต้ม)
'use strict';

const SIZE_POINTS = { small: 1, medium: 3, large: 8 };
const round1 = (v) => Math.round(v * 10) / 10;
const localISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const checklistDone = (task) => {
  const list = task.checklist || [];
  return list.length ? list.filter((c) => c.completed).length / list.length : 0;
};
const sizePoints = (task) => SIZE_POINTS[task.size] ?? SIZE_POINTS.medium;
const remaining = (task) => round1(sizePoints(task) * (1 - checklistDone(task)));
// งานมีเช็กลิสต์ → แต้มของคนนี้จากรายการที่ยังไม่ติ๊กที่เขาถือ · ไม่มีเช็กลิสต์ = null
const checklistShare = (task, id) => {
  const list = task.checklist || [];
  if (!list.length) return null;
  const mine = list.filter((c) => !c.completed && String(c.ownerId || c.createdBy || task.assigneeId || '') === id).length;
  return round1((sizePoints(task) / list.length) * mine);
};

const median = (values) => {
  const sorted = values.filter((v) => v > 0).sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const workloadSummary = (tasks, employees, now = new Date()) => {
  const today = localISO(now);
  const limit = new Date(now);
  limit.setDate(limit.getDate() + 7);
  const week = localISO(limit);
  const open = tasks.filter((t) => t.status !== 'completed');
  const people = employees.filter((e) => e.isActive !== false);
  const rows = people.map((e) => {
    const id = String(e.id);
    let points = 0;
    let overduePoints = 0;
    let overdue = 0;
    let dueSoon = 0;
    let assigned = 0;
    for (const t of open) {
      const isAssignee = String(t.assigneeId) === id;
      const isHelper = !isAssignee && (t.collaborators || []).some((c) => String(c) === id);
      const isReviewer = t.status === 'pending_review' && String(t.reviewerId) === id && !isAssignee;
      let p = 0;
      if (isReviewer) p = round1(sizePoints(t) * 0.25);
      else if (t.status === 'pending_review') continue;
      else if (checklistShare(t, id) !== null) {
        p = checklistShare(t, id);
        if (isAssignee) assigned += 1;
        else if (p === 0) continue;
      } else if (isAssignee) { p = remaining(t); assigned += 1; } else if (isHelper) p = round1(remaining(t) * 0.5);
      else continue;
      points += p;
      if (!isReviewer && t.dueDate && t.dueDate < today) { overduePoints += p; overdue += 1; }
      if (!isReviewer && t.dueDate && t.dueDate >= today && t.dueDate <= week) dueSoon += 1;
    }
    return { employeeId: id, name: e.name, points: round1(points), overdue, overduePoints: round1(overduePoints), dueSoon, assigned };
  });
  const mid = round1(median(rows.map((r) => r.points)));
  return {
    median: mid,
    rows: rows.map((r) => {
      const ratio = mid > 0 ? round1(r.points / mid) : null;
      let level = 'normal';
      if (r.points === 0) level = 'free';
      if ((ratio !== null && ratio >= 1.5 && r.points >= 5) || r.overdue > 0) level = 'heavy';
      if ((ratio !== null && ratio >= 2 && r.points >= 8) || r.overduePoints >= 8) level = 'over';
      return { ...r, ratio, level };
    }).sort((a, b) => b.points - a.points),
  };
};

module.exports = { workloadSummary };
