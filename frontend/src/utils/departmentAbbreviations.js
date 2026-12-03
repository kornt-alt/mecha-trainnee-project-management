// frontend/src/utils/departmentAbbreviations.js — ป้ายย่อแผนกสำหรับบัตรในหน้าต่างเข้าสู่ระบบ
//
// ทำไมดึงจาก MOCK_DEPARTMENTS: รหัสแผนกมีอยู่แล้วในข้อมูล (dept-1 → PE, dept-2 → EC …)
// ถ้าประดิษฐ์ตารางใหม่ขึ้นมาอีกชุดสองที่จะเพี้ยนกันได้เงียบ ๆ
import { MOCK_DEPARTMENTS } from '../data/mockData';

const normalize = (value) => value.trim().replace(/\s+/g, ' ').toLowerCase();

// คีย์เป็นชื่อแผนกที่ normalize แล้ว (ตัวพิมพ์เล็ก ตัดช่องว่างซ้ำ) → รหัสจาก mockData
// เช็ค typeof ด้วย: ชื่อแผนกที่ไม่ใช่ string จะทำให้ .trim() โยน TypeError ตอน import
// และลากหน้าต่างเข้าสู่ระบบทั้งอันพัง แทนที่จะถอยไปใช้ชื่อเต็มแบบปลอดภัย
export const DEPARTMENT_ABBREVIATIONS = MOCK_DEPARTMENTS.reduce((table, department) => {
  if (department && typeof department.name === 'string' && department.code) {
    table[normalize(department.name)] = department.code;
  }
  return table;
}, {});

// คืนรหัสย่อถ้ารู้จัก มิฉะนั้นคืนชื่อเต็มที่ตัดช่องว่างหัวท้ายแล้ว (คงตัวพิมพ์เดิมไว้)
// ต้องเช็ค own property: ตารางเป็น object ธรรมดาจึงสืบทอด Object.prototype ทำให้คีย์อย่าง
// "constructor" / "__proto__" คืน function หรือ object แทนที่จะเป็นข้อความ (บัตรจะพัง)
export function abbreviateDepartment(department) {
  if (typeof department !== 'string') return '';

  const trimmed = department.trim();
  if (!trimmed) return '';

  const normalized = trimmed.replace(/\s+/g, ' ').toLowerCase();
  const isKnown = Object.prototype.hasOwnProperty.call(DEPARTMENT_ABBREVIATIONS, normalized);

  return isKnown ? DEPARTMENT_ABBREVIATIONS[normalized] : trimmed;
}
