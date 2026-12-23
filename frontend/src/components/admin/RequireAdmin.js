// frontend/src/components/admin/RequireAdmin.js — Confirms Admin access against the backend session.
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMockData } from '../../context/MockDataContext';
import { useLoginSession } from '../../utils/session';

export default function RequireAdmin({ children }) {
  const { access } = useMockData();
  const session = useLoginSession();
  const backendAdmin = session?.user?.role === 'ADMIN';
  if (access.isAdmin || backendAdmin) return children;
  return (
    <div className="admin-denied" role="alert">
      <h1 className="h5 fw-bold mb-1">หน้านี้สำหรับผู้ดูแลระบบ</h1>
      <p className="text-muted mb-3">บัญชีของคุณไม่มีสิทธิ์ ADMIN — ติดต่อผู้ดูแลระบบถ้าต้องการใช้งาน</p>
      <Link to="/" className="btn btn-primary btn-sm">กลับหน้าหลัก</Link>
    </div>
  );
import { api } from '../../utils/api';
import { useLoginSession } from '../../utils/session';

export default function RequireAdmin({ children }) {
  const session = useLoginSession();
  const token = session?.token || '';
  const employeeId = session?.employeeId || '';
  const [verification, setVerification] = useState({ key: '', status: 'idle' });
  const key = token && employeeId ? `${token}:${employeeId}` : '';

  useEffect(() => {
    if (!key) {
      setVerification({ key: '', status: 'denied' });
      return undefined;
    }
    let active = true;
    setVerification({ key, status: 'checking' });
    api.get('/auth/me')
      .then((payload) => {
        const user = payload?.user;
        const matchesSession = String(user?.userid || '') === String(employeeId);
        if (active) setVerification({ key, status: matchesSession && user?.role === 'ADMIN' ? 'allowed' : 'denied' });
      })
      .catch(() => {
        if (active) setVerification({ key, status: 'denied' });
      });
    return () => { active = false; };
  }, [key, employeeId]);

  if (!key || (verification.key === key && verification.status === 'denied')) {
    return (
      <div className="admin-denied" role="alert">
        <h1 className="h5 fw-bold mb-1">หน้านี้สำหรับผู้ดูแลระบบ</h1>
        <p className="text-muted mb-3">บัญชีของคุณไม่มีสิทธิ์ ADMIN — ติดต่อผู้ดูแลระบบถ้าต้องการใช้งาน</p>
        <Link to="/" className="btn btn-primary btn-sm">กลับหน้าหลัก</Link>
      </div>
    );
  }
  if (verification.key !== key || verification.status !== 'allowed') return <div role="status">กำลังตรวจสอบสิทธิ์ผู้ดูแลระบบ...</div>;
  return children;
}
