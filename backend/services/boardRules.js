// backend/services/boardRules.js — กฎบอร์ด Post-it (pure, มีเทส backend/test/boardRules.test.js)
//
// เห็น: public / เจ้าของ / อยู่ใน collaborators · แก้เนื้อหา: เจ้าของ / collaborator role 'edit'
// ตั้งชื่อเปิดให้ทุกคนแก้ได้ แต่ visibility / collaborators / โปรเจกต์ / ลบ = เจ้าของเท่านั้น
'use strict';

const DATA_KEYS = ['items', 'groups', 'connectors', 'comments'];
const ROLES = ['edit', 'view'];

const collaboratorOf = (board, userid) => (board.collaborators || []).find((c) => String(c.userId) === String(userid)) || null;
const isOwner = (board, user) => Boolean(user) && String(board.owner_id ?? board.ownerId) === String(user.userid);
const canSee = (board, user) => Boolean(user) && (board.visibility === 'public' || isOwner(board, user) || Boolean(collaboratorOf(board, user.userid)));
const canEdit = (board, user) => isOwner(board, user) || collaboratorOf(board, user?.userid)?.role === 'edit';

// collaborators จากหน้าเว็บ → [{ userId, role }] ไม่ซ้ำ ไม่รวมเจ้าของ (รับ user เดิมของโหมด mock ด้วย)
const cleanCollaborators = (list, ownerId) => {
  const seen = new Set();
  const out = [];
  for (const c of Array.isArray(list) ? list : []) {
    const userId = String(c?.userId ?? c?.user ?? '').trim().toLowerCase();
    if (!userId || userId === String(ownerId).toLowerCase() || seen.has(userId)) continue;
    seen.add(userId);
    out.push({ userId, role: ROLES.includes(c?.role) ? c.role : 'edit' });
  }
  return out;
};

// เนื้อหาบอร์ด (ทุกอย่างนอกจากหัว) — เก็บเฉพาะ key ที่รู้จัก · viewport เป็นของแต่ละคนแต่เก็บค่าล่าสุดไว้ให้เปิดครั้งหน้า
const cleanData = (body) => {
  const data = {};
  for (const key of DATA_KEYS) data[key] = Array.isArray(body?.[key]) ? body[key] : [];
  const v = body?.viewport;
  data.viewport = v && typeof v === 'object'
    ? { panX: Number(v.panX) || 0, panY: Number(v.panY) || 0, scale: Number(v.scale) > 0 ? Number(v.scale) : 1 }
    : { panX: 0, panY: 0, scale: 1 };
  return data;
};

const cleanTitle = (value) => String(value ?? '').trim().slice(0, 200) || 'Untitled board';

// แถว DB (parse แล้ว) → shape เดียวกับบอร์ดของ frontend/src/utils/boardStore.js createBlankBoard + สิทธิ์ของคนที่ขอ
const view = (row, user) => ({
  id: row.id,
  title: row.title,
  visibility: row.visibility,
  projectId: row.project_id ? String(row.project_id) : '',
  ownerId: row.owner_id,
  collaborators: row.collaborators || [],
  version: row.version,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  ...(row.data ? cleanData(row.data) : {}),
  isOwner: isOwner(row, user),
  canEdit: canEdit(row, user),
});

module.exports = { canSee, canEdit, isOwner, cleanCollaborators, cleanData, cleanTitle, view };
