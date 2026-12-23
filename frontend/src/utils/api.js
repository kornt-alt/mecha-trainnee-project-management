// frontend/src/utils/api.js — Central authenticated API client for the app.
import { useCallback, useEffect, useRef, useState } from 'react';
import { API_ORIGIN, APP_BASE } from './config';
import { getSessionToken } from './session';
import { clearLoginSession, getAuthToken } from './session';

export const API_BASE = `${API_ORIGIN}${APP_BASE}/api`;

async function request(method, url, body, options = {}) {
  const token = getAuthToken();
  const headers = body ? { 'Content-Type': 'application/json' } : {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.headers) Object.assign(headers, options.headers);
  let res;
  try {
    res = await fetch(API_BASE + url, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(!options.public && getSessionToken() ? { Authorization: `Bearer ${getSessionToken()}` } : {}),
      },
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('ติดต่อเซิร์ฟเวอร์ไม่ได้ — เช็คว่า backend รันอยู่');
  }
  const data = await res.json().catch(() => null);
  if (res.ok && data === null) {
    throw new Error(`API ตอบกลับไม่ใช่ JSON — เช็ค ProxyPass ${APP_BASE}/api/ ใน config Apache`);
  }
  if (!res.ok) {
    if (res.status === 401) clearLoginSession();
    const err = new Error(data?.error || res.statusText || `คำขอล้มเหลว (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  get: (url) => request('GET', url),
  post: (url, body, options) => request('POST', url, body ?? {}, options),
  publicPost: (url, body) => request('POST', url, body ?? {}, { public: true }),
  put: (url, body) => request('PUT', url, body ?? {}),
  patch: (url, body) => request('PATCH', url, body ?? {}),
  del: (url) => request('DELETE', url),
};

export function useLoad(url, reloadKey) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const requestIdRef = useRef(0);

  const reload = useCallback(() => {
    const requestId = ++requestIdRef.current;
    if (!url) { setState({ data: null, error: null, loading: false }); return; }
    setState({ data: null, error: null, loading: true });
    api.get(url)
      .then((data) => {
        if (requestId !== requestIdRef.current) return;
        setState({ data, error: null, loading: false });
      })
      .catch((error) => {
        if (requestId !== requestIdRef.current) return;
        setState({ data: null, error: error.message, loading: false });
      });
  }, [url]);

  useEffect(() => {
    reload();
    return () => { requestIdRef.current += 1; };
  }, [reload, reloadKey]);

  return { ...state, reload };
}
