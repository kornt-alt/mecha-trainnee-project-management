// frontend/src/utils/session.js — Stores backend-authenticated sessions in the current tab only.
import { useEffect, useState } from 'react';

const KEY = 'mecha.session';
export const SESSION_CHANGE_EVENT = 'mecha-session-change';
// เซสชันจำอุปกรณ์ (Remember This Device) เก็บใน localStorage ข้ามการรีเฟรชและปิดเบราว์เซอร์
// เก็บแค่ employeeId กับเวลาหมดอายุเท่านั้น ห้ามเก็บรหัสผ่านเด็ดขาด
const EVENT = 'mecha-session-change';
export const REMEMBERED_KEY = 'mecha.remembered';
export const REMEMBERED_TTL_MS = 24 * 60 * 60 * 1000;

function decodeJwtExpiry(token) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const decoded = window.atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, '='));
    return JSON.parse(decoded).exp;
  } catch {
    return null;
  }
}

export function getLoginSession() {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    const session = JSON.parse(raw);
    if (session?.guest === true) return session;
    const expiry = typeof session?.token === 'string' ? decodeJwtExpiry(session.token) : null;
    if (!session?.token || !session?.user?.userid || !session?.user?.role
      || !Number.isFinite(expiry) || Date.now() >= expiry * 1000) {
      window.sessionStorage.removeItem(KEY);
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

function save(value) {
  try {
    if (value) window.sessionStorage.setItem(KEY, JSON.stringify(value));
    else window.sessionStorage.removeItem(KEY);
  } catch {
    // A blocked sessionStorage keeps the app usable as a guest.
  }
  window.dispatchEvent(new Event(SESSION_CHANGE_EVENT));
}

export const setLoginSession = (employeeId, token = null, user = null) => save({
  employeeId: String(employeeId),
  ...(token ? { token: String(token) } : {}),
  ...(user ? { user } : {}),
});
export const getSessionToken = () => getLoginSession()?.token || null;
export const getSessionUser = () => getLoginSession()?.user || null;
export const setAuthenticatedSession = ({ token, user }) => {
  if (!token || !user?.employeeId && !user?.userid) return false;
  const employeeId = user.employeeId || user.userid;
  setLoginSession(employeeId, token, { ...user, employeeId: String(employeeId) });
  return true;
};
export const clearAuthentication = () => clearLoginSession();
export function setLoginSession(auth) {
  if (!auth || typeof auth.token !== 'string' || !auth.user?.userid || !auth.user?.role) {
    throw new Error('ข้อมูลการเข้าสู่ระบบไม่ถูกต้อง');
  }
  const user = { ...auth.user, employeeId: String(auth.user.employeeId || auth.user.userid) };
  save({ token: auth.token, user, employeeId: user.employeeId, role: user.role });
}

export const continueAsGuest = () => save({ guest: true });
export const clearLoginSession = () => save(null);
export const hasAuthenticatedEmployee = (session) => Boolean(session?.token && session?.employeeId && session?.role);
export const getAuthToken = () => {
  const session = getLoginSession();
  return hasAuthenticatedEmployee(session) ? session.token : null;
};

export function getRememberedSession() {
  try {
    const raw = window.localStorage.getItem(REMEMBERED_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.employeeId || !Number.isFinite(parsed.expiresAt) || Date.now() >= parsed.expiresAt) {
      window.localStorage.removeItem(REMEMBERED_KEY);
      return null;
    }
    return { employeeId: String(parsed.employeeId), expiresAt: parsed.expiresAt };
  } catch {
    return null;
  }
}

export function setRememberedSession(employeeId) {
  try {
    window.localStorage.setItem(REMEMBERED_KEY, JSON.stringify({
      employeeId: String(employeeId),
      expiresAt: Date.now() + REMEMBERED_TTL_MS,
    }));
  } catch {
    // Remembering an employee ID is optional and never authenticates the session.
  }
  window.dispatchEvent(new Event(SESSION_CHANGE_EVENT));
}

export function clearRememberedSession() {
  let hadRecord = false;
  try {
    hadRecord = window.localStorage.getItem(REMEMBERED_KEY) !== null;
    if (hadRecord) window.localStorage.removeItem(REMEMBERED_KEY);
  } catch {
    // Storage may be unavailable.
  }
  if (hadRecord) window.dispatchEvent(new Event(SESSION_CHANGE_EVENT));
}

export function useLoginSession() {
  const [session, setSession] = useState(getLoginSession);
  useEffect(() => {
    const sync = () => setSession(getLoginSession());
    window.addEventListener(SESSION_CHANGE_EVENT, sync);
    return () => window.removeEventListener(SESSION_CHANGE_EVENT, sync);
  }, []);
  return session;
}
