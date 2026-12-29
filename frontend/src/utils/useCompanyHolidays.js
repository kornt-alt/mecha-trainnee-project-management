// frontend/src/utils/useCompanyHolidays.js — วันหยุดบริษัทของปฏิทินบน Header ใช้ได้ทั้งสองโหมด (utils/dataSource.js)
//
// mock = localStorage (utils/companyHolidays.js) ไม่ยิงเครือข่าย · api = /company-holidays (DB) + /company-calendar (ปฏิทิน Minebea ผ่าน proxy)
// range = { start, end } 'YYYY-MM-DD' ของช่วงที่ตารางแสดง · enabled = ปฏิทินเปิดอยู่ (ปิด = ไม่โหลด)
// save(id | '', draft) / remove(id) → { ok, error? } — ผู้เรียกแสดง error เอง
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, useLoad } from './api';
import { isApiMode } from './dataSource';
import { normalizeCompanyCalendarRecords } from './companyCalendar';
import { addCompanyHoliday, deleteCompanyHoliday, readCompanyHolidays, subscribeCompanyHolidays, updateCompanyHoliday } from './companyHolidays';

const calendarUrl = (range) => {
  const params = new URLSearchParams({ start: `${range.start}T00:00:00+07:00`, end: `${range.end}T23:59:59+07:00` });
  return `/company-calendar?${params}`;
};

export default function useCompanyHolidays({ enabled, range }) {
  const remote = isApiMode && enabled;
  const [localHolidays, setLocalHolidays] = useState(() => (isApiMode ? [] : readCompanyHolidays()));
  useEffect(() => (isApiMode ? undefined : subscribeCompanyHolidays(() => setLocalHolidays(readCompanyHolidays()))), []);

  const own = useLoad(remote ? '/company-holidays' : null);
  const minebea = useLoad(remote && range?.start ? calendarUrl(range) : null);
  const { reload: reloadOwn } = own;
  const { reload: reloadMinebea } = minebea;

  const holidays = useMemo(() => {
    if (!isApiMode) return localHolidays;
    return (Array.isArray(own.data) ? own.data : []).map((item) => ({ ...item, name: item.title, presetId: '' }));
  }, [localHolidays, own.data]);
  const minebeaCalendar = useMemo(
    () => normalizeCompanyCalendarRecords(Array.isArray(minebea.data) ? minebea.data : [], range?.start, range?.end),
    [minebea.data, range],
  );

  const reload = useCallback(() => { reloadOwn(); reloadMinebea(); }, [reloadOwn, reloadMinebea]);

  const save = useCallback(async (id, draft) => {
    if (!isApiMode) {
      const saved = id ? updateCompanyHoliday(id, draft) : addCompanyHoliday(draft);
      return saved ? { ok: true } : { ok: false, error: 'บันทึกวันหยุดไม่สำเร็จ — ตรวจวันที่และชื่อ (ชื่อซ้ำในวันเดียวกันไม่ได้)' };
    }
    const body = { title: draft.name, date: draft.date, description: draft.description, color: draft.color };
    try {
      if (id) await api.patch(`/company-holidays/${id}`, body);
      else await api.post('/company-holidays', body);
      reloadOwn();
      return { ok: true };
    } catch (err) { return { ok: false, error: err.message }; }
  }, [reloadOwn]);

  const remove = useCallback(async (id) => {
    if (!isApiMode) return deleteCompanyHoliday(id) ? { ok: true } : { ok: false, error: 'ลบวันหยุดไม่สำเร็จ' };
    try {
      await api.del(`/company-holidays/${id}`);
      reloadOwn();
      return { ok: true };
    } catch (err) { return { ok: false, error: err.message }; }
  }, [reloadOwn]);

  return {
    holidays, minebeaCalendar, reload, save, remove,
    loading: remote && (own.loading || minebea.loading),
    error: remote ? own.error : null,
    minebeaError: remote ? minebea.error : null,
  };
}
