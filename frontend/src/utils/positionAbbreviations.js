// frontend/src/utils/positionAbbreviations.js — ป้ายย่อตำแหน่งพนักงานสำหรับบัตรในหน้าต่างเข้าสู่ระบบ
//
// ทำไมต้องมีตารางแยก: การย่อด้วยอักษรตัวแรกของทุกคำให้ผลผิด เช่น
// "System Administrator" → SA แต่ "Systems Analyst" → SA เหมือนกัน (สับสนได้)
// จึงระบุรหัสจริงเป็นรายรายการ แล้วปล่อยตำแหน่งที่ไม่รู้จักให้แสดงชื่อเต็มเดิม

// คีย์เก็บเป็นตัวพิมพ์เล็กและตัดช่องว่างซ้ำแล้ว เพื่อให้เทียบได้แน่นอน (ดู normalize ด้านล่าง)
export const POSITION_ABBREVIATIONS = {
  'automation engineer': 'AE',
  'cad designer': 'CAD',
  'control engineer': 'CE',
  'design engineer': 'DE',
  'electrical engineer': 'EE',
  'frontend developer': 'FD',
  'full-stack developer': 'FSD',
  'human resources': 'HR',
  'maintenance engineer': 'MCE',
  'mechanical engineer': 'ME',
  'mechanical technician': 'MT',
  'ml engineer': 'MLE',
  'production engineer': 'PE',
  'production manager': 'PM',
  'production planner': 'PP',
  'production supervisor': 'PS',
  'project engineer': 'PJE',
  'project manager': 'PM',
  'quality engineer': 'QE',
  'senior developer': 'SRD',
  'software developer': 'SD',
  'software engineer': 'SE',
  'supervisor': 'SUP',
  'system administrator': 'SA',
  'systems analyst': 'SYA',
  'trainee': 'TR',
};

// คืนรหัสย่อถ้ารู้จัก มิฉะนั้นคืนชื่อเต็ม "ตามที่เขียนไว้" (ไม่ใช่ค่าที่ normalize แล้ว)
// เพื่อไม่ให้ตัวพิมพ์ของตำแหน่งที่ยังไม่มีในตารางเปลี่ยนไปโดยไม่ตั้งใจ
// ตัดช่องว่างหัวท้ายออก แต่คงช่องว่างภายในและตัวพิมพ์เดิมไว้ตามที่ผู้เขียนข้อมูลตั้งใจ
//
// ต้องเช็ค own property: ตารางเป็น object ธรรมดาจึงสืบทอด Object.prototype ทำให้คีย์อย่าง
// "constructor" / "__proto__" คืน function หรือ object แทนที่จะเป็นข้อความ (บัตรจะพัง)
export function abbreviatePosition(position) {
  if (typeof position !== 'string') return '';

  const trimmed = position.trim();
  if (!trimmed) return '';

  const normalized = trimmed.replace(/\s+/g, ' ').toLowerCase();
  const isKnown = Object.prototype.hasOwnProperty.call(POSITION_ABBREVIATIONS, normalized);

  return isKnown ? POSITION_ABBREVIATIONS[normalized] : trimmed;
}
