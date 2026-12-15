// frontend/src/services/authService.js — Authenticates employees against the backend login contract.
import { api } from '../utils/api';

export async function login(userid, password) {
  const result = await api.post('/auth/login', { userid, password });
  if (!result?.token || !result?.user?.userid || !result?.user?.role) {
    throw new Error('ข้อมูลการเข้าสู่ระบบไม่ถูกต้อง');
  }
  return result;
}
