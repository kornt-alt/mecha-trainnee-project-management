// frontend/src/components/auth/RegisterForm.js — ฟอร์มสมัครใช้งานในหน้าต่างเข้าสู่ระบบ (โหมด api เท่านั้น)
//
// ส่ง POST /auth/register → บัญชีรอ ADMIN อนุมัติที่หน้า /admin/users (ยัง login ไม่ได้ — ไม่ login ให้อัตโนมัติ)
// Section ดึงจาก GET /org (guest อ่านได้) · กฎฟอร์มอยู่ที่ utils/registration.js (มีเทส) · onPreview = ส่งข้อมูลไปโชว์บนบัตรด้านขวา
// ช่องรหัสบัตร (ไม่บังคับ): แตะบัตรที่เครื่องอ่าน (พิมพ์รหัส + Enter เอง) → เก็บไว้ใช้ "แตะบัตร" เข้าระบบหลังอนุมัติ
//   ลอกแบบ MECHA2_QC_GAUGE_SYSTEM RegisterForm: type=password ไม่โชว์รหัสบนจอ · Enter ย้ายไปช่องถัดไป ไม่ส่งฟอร์ม
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../../utils/api';
import { normalizeUserid, sectionGroups, validateRegistration, REGISTER_MIN_PASSWORD } from '../../utils/registration';

const EMPTY = { userid: '', rfid: '', name: '', position: '', departmentId: '', password: '', confirm: '' };

export default function RegisterForm({ onBack, onPreview }) {
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [org, setOrg] = useState(null);
  const [orgError, setOrgError] = useState('');
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(null); // { userid, name } หลังส่งคำขอสำเร็จ
  const [showPassword, setShowPassword] = useState(false);
  const firstRef = useRef(null);
  const doneRef = useRef(null);

  useEffect(() => {
    let alive = true;
    api.get('/org')
      .then((data) => { if (alive) setOrg(data); })
      .catch(() => { if (alive) setOrgError('โหลดรายชื่อ Section ไม่ได้ — ลองเปิดหน้าต่างนี้ใหม่'); });
    firstRef.current?.focus();
    return () => { alive = false; };
  }, []);

  useEffect(() => { if (done) doneRef.current?.focus(); }, [done]);

  const groups = sectionGroups(org);
  // ระบบใหม่ที่ ADMIN ยังไม่ได้ตั้งโครงองค์กร (/admin/org) — สมัครไม่ได้จนกว่าจะมี Section
  const noSections = Boolean(org) && !(org.sections || []).length;
  const sectionName = (id) => (org?.sections || []).find((section) => String(section.id) === String(id))?.name || '';

  const set = (key) => (event) => {
    const next = { ...form, [key]: event.target.value };
    setForm(next);
    setErrors((previous) => ({ ...previous, [key]: '' }));
    setServerError('');
    if (onPreview && ['userid', 'name', 'position', 'departmentId'].includes(key)) {
      const id = normalizeUserid(next.userid);
      onPreview(id || next.name ? { id: id || '—', name: next.name.trim() || 'ชื่อ-นามสกุล', position: next.position.trim(), department: sectionName(next.departmentId) } : null);
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    if (saving) return;
    const problems = validateRegistration(form);
    setErrors(problems);
    if (Object.keys(problems).length) {
      document.getElementById(`register-${Object.keys(problems)[0]}`)?.focus();
      return;
    }
    setSaving(true);
    try {
      const userid = normalizeUserid(form.userid);
      await api.post('/auth/register', {
        userid, name: form.name.trim(), position: form.position.trim() || undefined,
        departmentId: form.departmentId, password: form.password, rfid: form.rfid.trim() || undefined,
      });
      setDone({ userid, name: form.name.trim(), withCard: Boolean(form.rfid.trim()) });
    } catch (err) {
      setServerError(err.message || 'สมัครไม่สำเร็จ ลองใหม่อีกครั้ง');
    } finally {
      setSaving(false);
    }
  };

  if (done) {
    return (
      <div className="login-register-done" role="status">
        <div className="login-heading">
          <h1 id="login-title" tabIndex={-1} ref={doneRef}>ส่งคำขอแล้ว</h1>
          <p className="login-lede">
            บัญชี <strong>{done.userid}</strong> ({done.name}) รอผู้ดูแลระบบอนุมัติ
            — เมื่ออนุมัติแล้วจึงเข้าสู่ระบบด้วยรหัสพนักงานและรหัสผ่านที่ตั้งไว้{done.withCard ? ' หรือแตะบัตรที่ผูกไว้' : ''}ได้
          </p>
        </div>
        <button type="button" className="login-submit" onClick={() => onBack(done.userid)}>กลับไปหน้าเข้าสู่ระบบ</button>
      </div>
    );
  }

  const field = (key, label, input) => (
    <div className="login-field">
      <label htmlFor={`register-${key}`}>{label}</label>
      {input}
      <p className="login-error" id={`register-${key}-error`} role="alert">{errors[key]}</p>
    </div>
  );
  const inputProps = (key) => ({
    id: `register-${key}`, value: form[key], onChange: set(key),
    'aria-invalid': Boolean(errors[key]), 'aria-describedby': `register-${key}-error`,
  });

  return (
    <>
      <div className="login-heading">
        <h1 id="login-title">สมัครใช้งาน</h1>
        <p className="login-lede">กรอกข้อมูลแล้วรอผู้ดูแลระบบอนุมัติ จึงจะเข้าสู่ระบบได้</p>
      </div>

      <form className="login-form is-register" noValidate onSubmit={submit}>
        <div className="login-register-row">
        {field('userid', 'รหัสพนักงาน', <input type="text" ref={firstRef} autoComplete="username" placeholder="รหัสพนักงาน" maxLength={20} {...inputProps('userid')} />)}
        <div className="login-field">
          <label htmlFor="register-rfid">รหัสบัตร (ไม่บังคับ)</label>
          {/* เครื่องอ่านส่ง Enter ตามหลังรหัส — ย้ายไปช่องชื่อแทนการส่งฟอร์ม */}
          <div className="login-input-wrap">
            <input
              type="password"
              autoComplete="off"
              placeholder="แตะบัตร"
              {...inputProps('rfid')}
              onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); document.getElementById('register-name')?.focus(); } }}
            />
            {form.rfid && (
              <button type="button" className="login-toggle-password" onClick={() => { setForm((previous) => ({ ...previous, rfid: '' })); document.getElementById('register-rfid')?.focus(); }}>
                ล้าง
              </button>
            )}
          </div>
          <p className={errors.rfid ? 'login-error' : 'login-hint'} id="register-rfid-error" role={errors.rfid ? 'alert' : undefined}>
            {errors.rfid || (form.rfid.trim() ? 'รับรหัสบัตรแล้ว ✓' : '')}
          </p>
        </div>
        </div>
        {field('name', 'ชื่อ-นามสกุล', <input type="text" autoComplete="name" maxLength={120} {...inputProps('name')} />)}
        <div className="login-register-row">
          {field('position', 'ตำแหน่ง (ไม่บังคับ)', <input type="text" autoComplete="organization-title" maxLength={80} {...inputProps('position')} />)}
          {field('departmentId', 'Section ที่สังกัด', (
            <select {...inputProps('departmentId')} disabled={!org}>
              <option value="">{org ? 'เลือก Section' : orgError ? '—' : 'กำลังโหลด…'}</option>
              {groups.map((group) => (
                <optgroup key={group.id} label={group.name}>
                  {group.sections.map((section) => <option key={section.id} value={section.id}>{section.name}</option>)}
                </optgroup>
              ))}
            </select>
          ))}
        </div>
        <div className="login-register-row">
          {field('password', 'รหัสผ่าน', (
            <div className="login-input-wrap">
              <input type={showPassword ? 'text' : 'password'} autoComplete="new-password" placeholder={`อย่างน้อย ${REGISTER_MIN_PASSWORD} ตัว`} {...inputProps('password')} />
              <button type="button" className="login-toggle-password" aria-controls="register-password register-confirm" aria-pressed={showPassword} onClick={() => setShowPassword((visible) => !visible)}>
                {showPassword ? 'ซ่อน' : 'แสดง'}
              </button>
            </div>
          ))}
          {field('confirm', 'ยืนยันรหัสผ่าน', <input type={showPassword ? 'text' : 'password'} autoComplete="new-password" {...inputProps('confirm')} />)}
        </div>

        {noSections && <p className="login-error login-register-alert" role="alert">ยังไม่ได้ตั้งค่า Section ในระบบ — ติดต่อผู้ดูแลระบบก่อนสมัคร</p>}
        {(serverError || orgError) && <p className="login-error login-register-alert" role="alert">{serverError || orgError}</p>}
        <button className={`login-submit${saving ? ' is-loading' : ''}`} type="submit" disabled={saving || !org || noSections} aria-busy={saving}>
          <span className="login-spinner" aria-hidden="true" />
          <span>{saving ? 'กำลังส่งคำขอ…' : 'ส่งคำขอสมัคร'}</span>
        </button>
        <p className="login-switch">มีบัญชีแล้ว? <button type="button" className="login-link" onClick={() => onBack('')}>เข้าสู่ระบบ</button></p>
      </form>
    </>
  );
}
