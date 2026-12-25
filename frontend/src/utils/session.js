// frontend/src/utils/session.js — สถานะ login ของหน้าเว็บ (ช่วงยังไม่ต่อ backend: เก็บใน sessionStorage ของแท็บนี้)
//
// ทำไมมี: เดิมหน้าต่าง login เด้งทุกครั้งที่กลับหน้าหลัก และ login แล้วไม่ได้เปลี่ยนผู้ใช้จริง
// session = { employeeId, token? } หลัง login · { guest: true } เมื่อปิดหน้าต่าง login โดยไม่เข้าสู่ระบบ · null = ยังไม่ตัดสินใจ
// token (JWT จาก POST /auth/login) มีเฉพาะโหมด api (utils/dataSource.js) — เก็บที่ไฟล์นี้ที่เดียว · utils/api.js อ่านด้วย getAuthToken()
import { useEffect, useState } from 'react';

const KEY = 'mecha.session';
export const SESSION_CHANGE_EVENT = 'mecha-session-change';
// เซสชันจำอุปกรณ์ (Remember This Device) เก็บใน localStorage ข้ามการรีเฟรชและปิดเบราว์เซอร์
// เก็บแค่ employeeId กับเวลาหมดอายุเท่านั้น ห้ามเก็บรหัสผ่านเด็ดขาด
export const REMEMBERED_KEY = 'mecha.remembered';
export const REMEMBERED_TTL_MS = 24 * 60 * 60 * 1000; // หมดอายุ absoluta หลัง login 24 ชั่วโมง ไม่ยืดตามกิจกรรม

// sessionStorage ใช้ไม่ได้ในบางโหมด (private / ถูกบล็อก) — พังแล้วต้องไม่ทำให้แอปขาว
export function getLoginSession() {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function save(value) {
  try {
    if (value) window.sessionStorage.setItem(KEY, JSON.stringify(value));
    else window.sessionStorage.removeItem(KEY);
  } catch {
    // เก็บไม่ได้ก็ยังใช้งานต่อได้ แค่ refresh แล้วต้อง login ใหม่
  }
  window.dispatchEvent(new Event(SESSION_CHANGE_EVENT));
}

// token ที่ได้จาก login ระหว่างรอ animation ของหน้าต่าง login จบ — setLoginSession / setRememberedSession หยิบไปเก็บ
let stagedToken = null;
export const stageAuthToken = (token) => { stagedToken = token || null; };

// อายุ token จาก claim exp ของ JWT (ms) — อ่านไม่ได้ = null (ไม่ตรวจลายเซ็น แค่รู้ว่าหมดเมื่อไหร่)
export function tokenExpiresAt(token) {
  try {
    const payload = JSON.parse(window.atob(String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return Number.isFinite(payload.exp) ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

export const setLoginSession = (employeeId, token) => {
  const value = token || stagedToken;
  stagedToken = null;
  save({ employeeId: String(employeeId), ...(value ? { token: value } : {}) });
};
export const continueAsGuest = () => save({ guest: true });
export const clearLoginSession = () => { stagedToken = null; save(null); };
// token ปัจจุบัน (session ของแท็บ → เซสชันจำอุปกรณ์) · โหมด mock = null
export const hasAuthenticatedEmployee = (session) => Boolean(session?.employeeId);

export function getAuthToken() {
  return getLoginSession()?.token || getRememberedSession()?.token || null;
}

// ── เซสชันจำอุปกรณ์ (localStorage, ข้ามการปิดเบราว์เซอร์) ──
// คืน { employeeId, expiresAt, token? } ถ้ายังไม่หมดอายุ ถ้าไม่มี หรือหมดอายุแล้ว คืน null
export function getRememberedSession() {
  try {
    const raw = window.localStorage.getItem(REMEMBERED_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.employeeId || !Number.isFinite(parsed.expiresAt)) return null;
    if (Date.now() >= parsed.expiresAt) return null;
    return { employeeId: String(parsed.employeeId), expiresAt: parsed.expiresAt, ...(parsed.token ? { token: parsed.token } : {}) };
  } catch {
    return null;
  }
}

// เก็บเซสชันจำอุปกรณ์หลัง login สำเร็จ หมดอายุ absoluta หลังจาก 24 ชั่วโมง (โหมด api: ไม่เกินอายุ token)
export function setRememberedSession(employeeId) {
  try {
    const token = stagedToken;
    const tokenEnd = token ? tokenExpiresAt(token) : null;
    const expiresAt = Math.min(Date.now() + REMEMBERED_TTL_MS, tokenEnd || Infinity);
    window.localStorage.setItem(
      REMEMBERED_KEY,
      JSON.stringify({ employeeId: String(employeeId), expiresAt, ...(token ? { token } : {}) }),
    );
  } catch {
    // เก็บไม่ได้ก็ให้ใช้งานต่อไป แค่รีเฟรชแล้วต้องจำอุปกรณ์ใหม่
  }
  window.dispatchEvent(new Event(SESSION_CHANGE_EVENT));
}

// ลบเซสชันจำอุปกรณ์ออกจาก localStorage (ใช้เมื่อ logout)
export function clearRememberedSession() {
  let hadRecord = false;
  try {
    hadRecord = window.localStorage.getItem(REMEMBERED_KEY) !== null;
    if (hadRecord) window.localStorage.removeItem(REMEMBERED_KEY);
  } catch {
    // เก็บไม่ได้ก็ไม่ต้องทำอะไร
  }
  if (hadRecord) window.dispatchEvent(new Event(SESSION_CHANGE_EVENT));
}

// ค่า session ปัจจุบัน + render ใหม่เมื่อ login / ออกจากระบบ
export function useLoginSession() {
  const [session, setSession] = useState(getLoginSession);
  useEffect(() => {
    const sync = () => setSession(getLoginSession());
    window.addEventListener(SESSION_CHANGE_EVENT, sync);
    return () => window.removeEventListener(SESSION_CHANGE_EVENT, sync);
  }, []);
  return session;
}
