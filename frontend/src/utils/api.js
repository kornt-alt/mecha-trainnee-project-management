// frontend/src/utils/api.js — ตัวเรียก API ตัวเดียวของแอป (ทุกหน้ายิง backend ผ่านไฟล์นี้)
// backend ตอบ error มาในรูป { error: "..." } เสมอ (backend/middleware/errorHandler.js)
//
// แนบ token (utils/session.js getAuthToken) ทุกคำขอเมื่อ login แล้ว
// ⚠️ 401 ห้าม redirect เตะผู้ใช้ออก — ยิง event AUTH_EXPIRED_EVENT ให้ App.js เปิดหน้าต่าง login ทับหน้าเดิม
import { useCallback, useEffect, useRef, useState } from 'react';
import { API_ORIGIN, APP_BASE } from './config';
import { getAuthToken } from './session';

export const AUTH_EXPIRED_EVENT = 'mecha-auth-expired';

export const API_BASE = `${API_ORIGIN}${APP_BASE}/api`;

async function request(method, url, body) {
  let res;
  const token = getAuthToken();
  const headers = {
    ...(body ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  try {
    res = await fetch(API_BASE + url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    // fetch โยนตอนต่อ server ไม่ได้เลย (backend ไม่ได้รัน / พอร์ตผิด / CORS)
    throw new Error('ติดต่อเซิร์ฟเวอร์ไม่ได้ — เช็คว่า backend รันอยู่');
  }
  const data = await res.json().catch(() => null);
  // 200 แต่ไม่ใช่ JSON = Apache ไม่ได้ proxy /api ไป backend แล้ว RewriteRule ส่ง index.html มาแทน
  // ต้อง throw ไม่งั้นหน้าได้ null ไปใช้ต่อแล้วจอขาว
  if (res.ok && data === null) {
    throw new Error(`API ตอบกลับไม่ใช่ JSON — เช็ค ProxyPass ${APP_BASE}/api/ ใน config Apache`);
  }
  // token หมดอายุ / บัญชีถูกปิด — ยกเว้นตอน login เอง (ใส่รหัสผิดก็ได้ 401 แต่ไม่ใช่ session หมด)
  if (res.status === 401 && token && !url.startsWith('/auth/login')) {
    window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
  }
  if (!res.ok) {
    const err = new Error(data?.error || res.statusText || `คำขอล้มเหลว (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// ส่ง / รับไฟล์ดิบ (ไฟล์แนบของงาน — backend/routes/attachments.js) · แนบ token เหมือน request · 401 ยิง AUTH_EXPIRED_EVENT เหมือนกัน
async function rawRequest(method, url, { body, contentType } = {}) {
  const token = getAuthToken();
  let res;
  try {
    res = await fetch(API_BASE + url, {
      method,
      headers: { ...(contentType ? { 'Content-Type': contentType } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body,
    });
  } catch {
    throw new Error('ติดต่อเซิร์ฟเวอร์ไม่ได้ — เช็คว่า backend รันอยู่');
  }
  if (res.status === 401 && token) window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    const err = new Error(data?.error || (res.status === 413 ? 'ไฟล์ใหญ่เกินไป' : `คำขอล้มเหลว (${res.status})`));
    err.status = res.status;
    throw err;
  }
  return res;
}

export const api = {
  get: (url) => request('GET', url),
  post: (url, body) => request('POST', url, body ?? {}),
  put: (url, body) => request('PUT', url, body ?? {}),
  patch: (url, body) => request('PATCH', url, body ?? {}),
  del: (url, body) => request('DELETE', url, body),
  // file = File/Blob → JSON ที่ server ตอบ · ใช้ <a href> ตรงไม่ได้เพราะต้องแนบ token
  upload: async (url, file) => (await rawRequest('POST', url, { body: file, contentType: file.type || 'application/octet-stream' })).json(),
  download: async (url) => (await rawRequest('GET', url)).blob(),
};

/** โหลดข้อมูลจาก GET url → { data, error, loading, reload } · url = null คือยังไม่โหลด */
export function useLoad(url) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  // ลำดับของ request ล่าสุด — เทียบก่อน setState ทุกครั้ง เพื่อไม่ให้ response เก่า
  // ที่ตอบช้ากว่า overwrite ข้อมูลใหม่ (กรณี url/filter เปลี่ยนเร็ว ๆ)
  const requestIdRef = useRef(0);

  const reload = useCallback(() => {
    const requestId = ++requestIdRef.current;
    if (!url) { setState({ data: null, error: null, loading: false }); return; }
    setState((s) => ({ ...s, loading: true }));
    api.get(url)
      .then((data) => {
        if (requestId !== requestIdRef.current) return; // มี request ใหม่กว่า — ทิ้ง response นี้
        setState({ data, error: null, loading: false });
      })
      .catch((e) => {
        if (requestId !== requestIdRef.current) return;
        setState({ data: null, error: e.message, loading: false });
      });
  }, [url]);

  // รัน useEffect แทนเดิม (เดิมใช้ useEffect(reload) แบบไม่มี cleanup)
  // cleanup เพิ่มเลข request → ยกเลิก pending request เมื่อ url เปลี่ยน
  // และกัน setState หลัง component unmount (รวมถึงกรณี React Strict Mode ที่ effect รันซ้ำ)
  useEffect(() => {
    reload();
    return () => { requestIdRef.current += 1; };
  }, [reload]);

  return { ...state, reload };
}
