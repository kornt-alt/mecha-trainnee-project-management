// frontend/src/components/common/CalendarDropdown.js — ปฏิทินแบบเต็ม (Full Calendar) แบบ Dropdown พร้อมแอนิเมชันที่นุ่มนวล
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Modal, Button } from 'react-bootstrap';
import {
  ChevronLeft,
  ChevronRight,
  CalendarDays,
  CircleAlert,
  CircleCheck,
  Maximize,
  Plus,
  Pencil,
  Trash2,
} from './Icons';
import { api, useLoad } from '../../utils/api';
import { getLoginSession } from '../../utils/session';
import { taskStatusLabel } from '../../utils/labels';
import { THAI_MONTH_NAMES_FULL } from '../../utils/thaiMonths';
import { formatDateDisplay, useEmployeeDateFormat } from '../../utils/datePreferences';
import { toLocalDateKey } from '../../utils/localDate';
import { normalizeCompanyCalendarRecords, presentCalendarColor, shortCalendarTitle } from '../../utils/companyCalendar';
import { addCompanyHolidayPreset, companyHolidayColorPresentation, deleteCompanyHolidayPreset, readCompanyHolidayPresets, readRecentHolidayColors, rememberHolidayColor, resolveCompanyHolidayColor, updateCompanyHolidayPreset } from '../../utils/companyHolidays';
import { addPersonalEvent, deletePersonalEvent, readPersonalEvents, subscribePersonalEvents, updatePersonalEvent } from '../../utils/personalCalendarEvents';
import { addPersonalEventPreset, deletePersonalEventPreset, readPersonalEventPresets, readPersonalRecentColors, rememberPersonalColor, subscribePersonalCalendarPreferences, updatePersonalEventPreset } from '../../utils/personalCalendarPreferences';

const THAI_DAYS = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];

const THAI_DAYS_FULL = [
  'วันอาทิตย์', 'วันจันทร์', 'วันอังคาร', 'วันพุธ',
  'วันพฤหัสบดี', 'วันศุกร์', 'วันเสาร์'
];

export default function CalendarDropdown({
  isOpen,
  onClose,
  currentTime = new Date(),
}) {
  const actorId = getLoginSession()?.user?.userid;
  const session = getLoginSession();
  const { data: taskData } = useLoad(isOpen ? '/tasks' : null);
  const { data: holidayData, loading: holidaysLoading, error: holidaysError, reload: reloadHolidays } = useLoad(isOpen ? '/company-holidays' : null);
  const [viewRange, setViewRange] = useState(null);
  const { data: minebeaData, loading: minebeaLoading, error: minebeaError } = useLoad(isOpen && viewRange ? `/company-calendar?start=${encodeURIComponent(`${viewRange.start}T00:00:00+07:00`)}&end=${encodeURIComponent(`${viewRange.end}T23:59:59+07:00`)}` : null);
  const minebeaCalendar = useMemo(() => normalizeCompanyCalendarRecords(Array.isArray(minebeaData) ? minebeaData : [], viewRange?.start, viewRange?.end), [minebeaData, viewRange]);
  const minebeaEvents = minebeaCalendar.events;
  const minebeaBackgrounds = useMemo(() => minebeaCalendar.backgroundMarkers.reduce((map, item) => { (map[item.date] ||= []).push(item); return map; }, {}), [minebeaCalendar]);
  const tasks = useMemo(() => (Array.isArray(taskData) ? taskData : []), [taskData]);
  const isAdmin = session?.user?.role === 'ADMIN';
  const holidays = useMemo(() => (Array.isArray(holidayData) ? holidayData.map((item) => ({ ...item, name: item.title, color: item.color, presetId: '' })) : []), [holidayData]);
  const [holidayPresets, setHolidayPresets] = useState(readCompanyHolidayPresets);
  const [presetDraft, setPresetDraft] = useState(null);
  const [recentHolidayColors, setRecentHolidayColors] = useState(readRecentHolidayColors);
  const [expanded, setExpanded] = useState(false);
  const [personalEvents, setPersonalEvents] = useState(() => readPersonalEvents(actorId));
  const [personalDraft, setPersonalDraft] = useState(null);
  const [personalPresets, setPersonalPresets] = useState(() => readPersonalEventPresets(actorId));
  const [personalRecentColors, setPersonalRecentColors] = useState(() => readPersonalRecentColors(actorId));
  const [personalPresetDraft, setPersonalPresetDraft] = useState(null);
  useEffect(() => { setPersonalEvents(readPersonalEvents(actorId)); setPersonalPresets(readPersonalEventPresets(actorId)); setPersonalRecentColors(readPersonalRecentColors(actorId)); }, [actorId]);
  useEffect(() => subscribePersonalCalendarPreferences(() => { setPersonalPresets(readPersonalEventPresets(actorId)); setPersonalRecentColors(readPersonalRecentColors(actorId)); }), [actorId]);
  useEffect(() => subscribePersonalEvents(() => setPersonalEvents(readPersonalEvents(actorId))), [actorId]);
  const [holidayDraft, setHolidayDraft] = useState(null);
  const [dateFormat] = useEmployeeDateFormat();
  const containerRef = useRef(null);
  useEffect(() => { if (!isOpen) { setExpanded(false); setHolidayDraft(null); setPersonalDraft(null); setPresetDraft(null); setPersonalPresetDraft(null); } }, [isOpen]);
  const [selectedTask, setSelectedTask] = useState(null);
  useEffect(() => {
    if (!isOpen) {
      setSelectedTask(null);
    }
  }, [isOpen]);

  // วันและเดือนที่กำลังเปิดดูในปฏิทิน
  const [viewDate, setViewDate] = useState(() => new Date(currentTime));
  // วันที่ผู้ใช้คลิกเลือกดูรายละเอียด
  const [selectedDate, setSelectedDate] = useState(() => new Date(currentTime));
  // โหมดเลือกเดือน/ปีแบบเร็ว (Quick Select)
  const [isMonthSelectOpen, setIsMonthSelectOpen] = useState(false);

  // เมื่อเปิด dropdown มา ให้เริ่มต้นที่เดือนของวันที่เลือก
  useEffect(() => {
    if (isOpen) {
      setViewDate(new Date(selectedDate));
    }
  }, [isOpen, selectedDate]);

  // ปิดเมื่อคลิกนอกพื้นที่ (Click Outside)
  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event) => {
      if (selectedTask) return;
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        onClose();
      }
    };

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose, selectedTask]);

  const viewYear = viewDate.getFullYear();
  const viewMonth = viewDate.getMonth();

  // ฟังก์ชันเลื่อนเดือน
  const handlePrevMonth = () => {
    setViewDate(new Date(viewYear, viewMonth - 1, 1));
  };

  const handleNextMonth = () => {
    setViewDate(new Date(viewYear, viewMonth + 1, 1));
  };

  // ฟังก์ชันกระโดดกลับมา "วันนี้"
  const handleGoToday = () => {
    const today = new Date(currentTime);
    setViewDate(new Date(today));
    setSelectedDate(new Date(today));
    setIsMonthSelectOpen(false);
  };

  // แมปงานตาม dueDate (รูปแบบ 'YYYY-MM-DD')
  const tasksByDueDate = useMemo(() => {
    const map = {};
    if (!tasks || !Array.isArray(tasks)) return map;
    tasks.filter((task) => String(task.assigneeId) === String(actorId)).forEach((t) => {
      if (t.dueDate) {
        if (!map[t.dueDate]) {
          map[t.dueDate] = [];
        }
        map[t.dueDate].push(t);
      }
    });
    return map;
  }, [tasks, actorId]);

  // คำนวณตารางวันในเดือน
  const calendarCells = useMemo(() => {
    const firstDayOfWeek = new Date(viewYear, viewMonth, 1).getDay(); // 0 = Sunday
    const daysInCurrentMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const daysInPrevMonth = new Date(viewYear, viewMonth, 0).getDate();

    const cells = [];

    // วันของเดือนก่อนหน้า (Leading Days)
    for (let i = firstDayOfWeek - 1; i >= 0; i--) {
      const dayNum = daysInPrevMonth - i;
      const dateObj = new Date(viewYear, viewMonth - 1, dayNum);
      const isoStr = `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
      cells.push({
        day: dayNum,
        date: dateObj,
        isoStr,
        isCurrentMonth: false,
        isPrevMonth: true,
      });
    }

    // วันของเดือนปัจจุบัน
    for (let dayNum = 1; dayNum <= daysInCurrentMonth; dayNum++) {
      const dateObj = new Date(viewYear, viewMonth, dayNum);
      const isoStr = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
      cells.push({
        day: dayNum,
        date: dateObj,
        isoStr,
        isCurrentMonth: true,
      });
    }

    // วันของเดือนถัดไป (Trailing Days) ให้เต็มสัปดาห์ (42 ช่อง หรือ 35 ช่อง)
    const remainingCells = (cells.length > 35 ? 42 : 35) - cells.length;
    for (let dayNum = 1; dayNum <= remainingCells; dayNum++) {
      const dateObj = new Date(viewYear, viewMonth + 1, dayNum);
      const isoStr = `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
      cells.push({
        day: dayNum,
        date: dateObj,
        isoStr,
        isCurrentMonth: false,
        isNextMonth: true,
      });
    }

    return cells;
  }, [viewYear, viewMonth]);
  useEffect(() => { setViewRange({ start: calendarCells[0]?.isoStr, end: calendarCells[calendarCells.length - 1]?.isoStr }); }, [calendarCells]);

  // เช็กว่าเป็น "วันนี้" หรือไม่
  const isToday = (dateObj) => {
    return (
      dateObj.getFullYear() === currentTime.getFullYear() &&
      dateObj.getMonth() === currentTime.getMonth() &&
      dateObj.getDate() === currentTime.getDate()
    );
  };

  // เช็กว่าเป็น "วันที่เลือก" หรือไม่
  const isSelected = (dateObj) => {
    return (
      dateObj.getFullYear() === selectedDate.getFullYear() &&
      dateObj.getMonth() === selectedDate.getMonth() &&
      dateObj.getDate() === selectedDate.getDate()
    );
  };

  // วันที่เลือกในรูปแบบ YYYY-MM-DD
  const selectedDateIso = toLocalDateKey(selectedDate);
  const selectedDayTasks = tasksByDueDate[selectedDateIso] || [];
  const holidaysByDate = useMemo(() => holidays.reduce((map, item) => { (map[item.date] ||= []).push(item); return map; }, {}), [holidays]);
  const selectedDayHolidays = holidaysByDate[selectedDateIso] || [];
  const minebeaByDate = useMemo(() => minebeaEvents.reduce((map, item) => { (map[item.date] ||= []).push(item); return map; }, {}), [minebeaEvents]);
  const selectedDayMinebea = minebeaByDate[selectedDateIso] || [];
  const selectedDayCompanyHolidays = [...selectedDayHolidays.map((item) => ({ ...item, source: 'MECHA', key: `mecha-${item.id}` })), ...selectedDayMinebea.map((item) => ({ ...item, source: 'Minebea', key: `minebea-${item.id}`, name: item.title }))];
  const personalEventsByDate = useMemo(() => personalEvents.reduce((map, item) => { (map[item.date] ||= []).push(item); return map; }, {}), [personalEvents]);
  const selectedDayPersonalEvents = personalEventsByDate[selectedDateIso] || [];
  const normalizedHolidayTitle = (value) => String(value || '').trim().toLowerCase();
  const availableHolidayPresets = useMemo(() => holidayPresets.filter((preset) => !holidays.some((holiday) => holiday.id !== holidayDraft?.holidayId && holiday.date === holidayDraft?.date && normalizedHolidayTitle(holiday.name) === normalizedHolidayTitle(preset.title))), [holidayPresets, holidays, holidayDraft?.date, holidayDraft?.holidayId]);
  const commitPersonalEvent = () => {
    const saved = personalDraft?.id ? updatePersonalEvent(actorId, personalDraft.id, personalDraft) : addPersonalEvent(actorId, personalDraft || {});
    if (saved) { rememberPersonalColor(actorId, personalDraft.color); setPersonalEvents(readPersonalEvents(actorId)); setPersonalRecentColors(readPersonalRecentColors(actorId)); setPersonalDraft(null); }
  };
  const commitHoliday = async () => {
    const preset = holidayPresets.find((item) => item.id === holidayDraft?.presetId);
    const draft = { ...holidayDraft, color: preset?.color || holidayDraft?.color };
    try {
      if (holidayDraft?.holidayId) await api.patch(`/company-holidays/${holidayDraft.holidayId}`, { title: draft.name, date: draft.date, description: draft.description, color: draft.color });
      else await api.post('/company-holidays', { title: draft.name, date: draft.date, description: draft.description, color: draft.color });
      rememberHolidayColor(draft.color); setRecentHolidayColors(readRecentHolidayColors()); setHolidayDraft(null); reloadHolidays();
    } catch (error) { window.alert(error.message); }
  };

  // การแสดงผลวันที่เลือกแบบทางการ
  const selectedDayName = THAI_DAYS_FULL[selectedDate.getDay()];
  const selectedDateNumber = selectedDate.getDate();
  const selectedMonthName = THAI_MONTH_NAMES_FULL[selectedDate.getMonth()];
  const selectedYearBE = selectedDate.getFullYear() + 543;
  const isSelectedToday = isToday(selectedDate);

  // แปลงเวลาปัจจุบันเป็นตัวเลขสองหลัก
  const curHours = String(currentTime.getHours()).padStart(2, '0');
  const curMinutes = String(currentTime.getMinutes()).padStart(2, '0');
  const curSeconds = String(currentTime.getSeconds()).padStart(2, '0');

  if (!isOpen) return null;

  return (
    <div
      ref={containerRef}
      className={`calendar-dropdown-menu ${isOpen ? 'show' : ''} ${expanded ? 'calendar-expanded' : ''}`}
      role="dialog"
      aria-label="ปฏิทินระบุวันและเวลา"
    >
      <div className="calendar-expand-row">
        <button type="button" className="calendar-expand-btn" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
          <Maximize size={15} />{expanded ? 'ย่อปฏิทิน' : 'ขยายปฏิทิน'}
        </button>
      </div>
      {/* ── ส่วนหัวปฏิทิน: นาฬิกาดิจิทัลแบบเรียลไทม์ ── */}
      <div className="calendar-clock-banner">
        <div className="d-flex align-items-center justify-content-between">
          <div className="d-flex align-items-center gap-2">
            <span className="live-clock-dot" title="อัปเดตแบบเรียลไทม์" />
            <span className="live-clock-digits">
              {curHours}:{curMinutes}:{curSeconds} <small className="live-clock-unit">น.</small>
            </span>
          </div>
          <span className="live-clock-tz text-muted">เวลามาตรฐาน ICT (GMT+7)</span>
        </div>
        <div className="live-clock-subtext mt-1 text-muted">
          {THAI_DAYS_FULL[currentTime.getDay()]}ที่ {currentTime.getDate()} {THAI_MONTH_NAMES_FULL[currentTime.getMonth()]} พ.ศ. {currentTime.getFullYear() + 543}
        </div>
      </div>

      {/* ── แถบนำทางเดือนและปี ── */}
      <div className="calendar-header-nav">
        <div className="d-flex align-items-center gap-1">
          <button
            type="button"
            className="calendar-nav-btn"
            onClick={handlePrevMonth}
            title="เดือนก่อนหน้า"
            aria-label="เดือนก่อนหน้า"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            className="calendar-nav-btn"
            onClick={handleNextMonth}
            title="เดือนถัดไป"
            aria-label="เดือนถัดไป"
          >
            <ChevronRight size={16} />
          </button>
        </div>

        <div className="calendar-month-title-wrap">
          <button
            type="button"
            className="calendar-month-title-btn"
            onClick={() => setIsMonthSelectOpen(!isMonthSelectOpen)}
            title="คลิกเพื่อเลือกเดือน/ปีอย่างรวดเร็ว"
          >
            <span className="calendar-month-name">{THAI_MONTH_NAMES_FULL[viewMonth]}</span>
            <span className="calendar-year-be">{viewYear + 543}</span>
            <span className="calendar-year-ce text-muted">({viewYear})</span>
          </button>
        </div>

        <button
          type="button"
          className="calendar-today-btn"
          onClick={handleGoToday}
          title="กลับไปที่วันปัจจุบัน"
        >
          <CalendarDays size={13} className="me-1" />
          วันนี้
        </button>
      </div>

      {/* เมนูเลือกเดือน/ปีแบบเร็ว (Quick Month Selector) */}
      {isMonthSelectOpen && (
        <div className="calendar-quick-selector animate-fade-in">
          <div className="quick-selector-header d-flex justify-content-between align-items-center mb-2 px-1">
            <span className="fw-semibold small text-ink">เลือกเดือน</span>
            <div className="d-flex align-items-center gap-1">
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary py-0 px-2"
                style={{ fontSize: '0.75rem' }}
                onClick={() => setViewDate(new Date(viewYear - 1, viewMonth, 1))}
              >
                -1 ปี
              </button>
              <span className="fw-bold small text-primary">{viewYear + 543}</span>
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary py-0 px-2"
                style={{ fontSize: '0.75rem' }}
                onClick={() => setViewDate(new Date(viewYear + 1, viewMonth, 1))}
              >
                +1 ปี
              </button>
            </div>
          </div>
          <div className="quick-months-grid">
            {THAI_MONTH_NAMES_FULL.map((mName, mIdx) => (
              <button
                key={mName}
                type="button"
                className={`quick-month-btn ${mIdx === viewMonth ? 'active' : ''}`}
                onClick={() => {
                  setViewDate(new Date(viewYear, mIdx, 1));
                  setIsMonthSelectOpen(false);
                }}
              >
                {mName}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── หัวตารางวันในสัปดาห์ (อา - ส) ── */}
      <div className="calendar-weekdays-row">
        {THAI_DAYS.map((dayLabel, idx) => (
          <div
            key={dayLabel}
            className={`calendar-weekday-cell ${idx === 0 ? 'weekend-sun' : idx === 6 ? 'weekend-sat' : ''}`}
          >
            {dayLabel}
          </div>
        ))}
      </div>

      {/* ── ตารางวัน (Grid) ── */}
      <div className="calendar-days-grid">
        {calendarCells.map((cell) => {
          const isCellToday = isToday(cell.date);
          const isCellSelected = isSelected(cell.date);
          const cellTasks = tasksByDueDate[cell.isoStr] || [];
          const cellPersonalEvents = personalEventsByDate[cell.isoStr] || [];
          const hasPersonalEvents = cellPersonalEvents.length > 0;
          const cellHolidays = holidaysByDate[cell.isoStr] || [];
          const cellMinebeaEvents = minebeaByDate[cell.isoStr] || [];
          const isSunday = cell.date.getDay() === 0;
          const isSaturday = cell.date.getDay() === 6;
          const hasHoliday = cellHolidays.length > 0;
          const cellHolidayPresentation = companyHolidayColorPresentation(cellHolidays[0]?.color);
          const cellHolidayColor = cellHolidayPresentation.background;
          const hasMinebea = cellMinebeaEvents.length > 0;
          const cellMinebeaBackgrounds = minebeaBackgrounds[cell.isoStr] || [];
          const hasMinebeaBackground = cellMinebeaBackgrounds.length > 0;
          const hasTasks = cellTasks.length > 0;
          const hasUrgentTask = cellTasks.some((t) => t.priority === 'urgent' || t.status === 'in_progress');

          return (
            <button
              key={cell.isoStr + (cell.isPrevMonth ? '-prev' : cell.isNextMonth ? '-next' : '')}
              type="button"
              style={{ '--holiday-color': cellHolidayColor, '--holiday-ink': cellHolidayPresentation.text, '--holiday-accent': cellHolidayPresentation.accent, backgroundColor: hasHoliday && !isCellSelected ? cellHolidayColor : undefined, '--minebea-background': presentCalendarColor(cellMinebeaBackgrounds[0]?.color) || 'transparent' }}
                            className={`calendar-day-btn ${!cell.isCurrentMonth ? 'other-month' : ''} ${isCellToday ? 'is-today' : ''} ${isCellSelected ? 'is-selected' : ''} ${hasTasks ? 'has-tasks' : ''} ${hasHoliday ? 'has-holiday' : ''} ${hasMinebeaBackground ? 'has-minebea-background' : ''} ${hasPersonalEvents ? 'has-personal-events' : ''}`}
              onClick={() => {
                setSelectedDate(new Date(cell.date));
                // ถ้าคลิกวันของเดือนก่อนหน้าหรือถัดไป ให้เลื่อนหน้าจอไปยังเดือนนั้นด้วย
                if (!cell.isCurrentMonth) {
                  setViewDate(new Date(cell.date.getFullYear(), cell.date.getMonth(), 1));
                }
              }}
              title={`${cell.day} ${THAI_MONTH_NAMES_FULL[cell.date.getMonth()]} ${cell.date.getFullYear() + 543}${hasTasks ? ` (${cellTasks.length} งาน)` : ''}${hasHoliday ? ` (${cellHolidays.map((item) => item.name).join(', ')})` : ''}`}
              aria-label={`${cell.day} ${THAI_MONTH_NAMES_FULL[cell.date.getMonth()]} ${cell.date.getFullYear() + 543}${hasHoliday ? ' มีวันหยุดบริษัท' : ''}`}
            >
              <span className="day-number">{cell.day}</span>
              {(hasTasks || hasHoliday || hasMinebea || hasPersonalEvents) && <span className={`calendar-indicators${hasMinebea ? ' has-minebea-label' : ''}`} aria-hidden="true">
                {hasTasks && <i className={`task-indicator-dot ${hasUrgentTask ? 'dot-urgent' : 'dot-normal'}`} />}
                {!hasMinebea && cellHolidays.map((holiday) => <i key={holiday.id} className="holiday-indicator-dot" style={{ backgroundColor: companyHolidayColorPresentation(holiday.color).accent }} />)}
                {hasMinebea && <span className="minebea-holiday-label" title={cellMinebeaEvents.map((item) => item.title).join(', ')}>{cellMinebeaEvents.length > 1 ? `${cellMinebeaEvents.length} วันหยุด` : shortCalendarTitle(cellMinebeaEvents[0].title)}</span>}
                {cellPersonalEvents.map((event) => <i key={event.id} className="personal-event-indicator-dot" style={{ backgroundColor: event.color }} />)}
              </span>}
            </button>
          );
        })}
      </div>

      {/* ── แถบรายละเอียดวันที่ถูกเลือก (Selected Date Details) ── */}
      <div className="calendar-footer-panel">
        <div className="d-flex align-items-center justify-content-between mb-2">
          <div className="d-flex align-items-center gap-2">
            <span className="selected-date-badge">
              {selectedDayName}ที่ {selectedDateNumber} {selectedMonthName} {selectedYearBE}
            </span>
            {isSelectedToday && <span className="today-chip">วันนี้</span>}
          </div>
          {!isSelectedToday && (
            <button
              type="button"
              className="btn btn-link btn-sm p-0 text-decoration-none selected-today-link"
              onClick={handleGoToday}
            >
              ไปที่วันนี้
            </button>
          )}
        </div>

        <section className="calendar-holidays" aria-label="วันหยุดบริษัท">{(holidaysLoading || minebeaLoading) && <div className="calendar-no-holiday">กำลังโหลดวันหยุดบริษัท…</div>}{(holidaysError || minebeaError) && <div className="calendar-no-holiday">ไม่สามารถโหลดวันหยุดบริษัทได้ <button type="button" onClick={reloadHolidays}>ลองใหม่</button></div>}
          <div className="calendar-holiday-heading">วันหยุดบริษัท {isAdmin && <button type="button" className="calendar-holiday-add calendar-company-holiday-add" onClick={() => setHolidayDraft({ date: selectedDateIso, name: '', description: '', color: '#f08070', presetId: '', holidayId: '' })}><Plus size={14} /> เพิ่มวันหยุด</button>}</div>
          {selectedDayCompanyHolidays.map((holiday) => { const presentation = holiday.source === 'MECHA' ? companyHolidayColorPresentation(holiday.color) : null; return <div className={`calendar-holiday-item${holiday.source === 'MECHA' ? ' calendar-holiday-item-mecha' : ''}`} key={holiday.key} style={presentation ? { '--holiday-color': presentation.background, '--holiday-ink': presentation.text, '--holiday-accent': presentation.accent, backgroundColor: presentation.background, borderLeftColor: presentation.accent } : { '--holiday-color': holiday.color || '#E8F5E9' }}>
            <div className="calendar-holiday-content"><div className="calendar-holiday-copy"><strong title={holiday.name}>{holiday.name}</strong><span>{formatDateDisplay(holiday.date, dateFormat)}{holiday.description ? ` · ${holiday.description}` : ''} · <em className={`calendar-holiday-source calendar-holiday-source-${holiday.source.toLowerCase()}`}>{holiday.source}</em></span></div></div>
            {holiday.source === 'MECHA' && isAdmin && <div className="calendar-source-groups">
              <div className="calendar-source-group" role="group" aria-label={`วันหยุดที่ Admin เพิ่มเอง ${holiday.name}`}><span className="calendar-source-label">วันหยุดที่ Admin เพิ่มเอง</span><div className="calendar-holiday-actions"><button type="button" aria-label={`แก้ไขวันหยุด ${holiday.name}`} onClick={() => setHolidayDraft({ ...holiday, color: resolveCompanyHolidayColor(holiday.color), holidayId: holiday.id })}><Pencil size={14} /> แก้ไข</button><button type="button" aria-label={`ลบวันหยุด ${holiday.name}`} onClick={async () => { try { await api.del(`/company-holidays/${holiday.id}`); reloadHolidays(); } catch (error) { window.alert(error.message); } }}><Trash2 size={14} /> ลบ</button></div></div>

            </div>}
          </div>; })}
          {!selectedDayCompanyHolidays.length && <div className="calendar-no-holiday">ไม่มีวันหยุดบริษัทในวันนี้</div>}
        </section>
        {holidayDraft && <form className="calendar-holiday-form" onSubmit={(event) => { event.preventDefault(); commitHoliday(); }}>
          <div className="holiday-template-row"><label htmlFor="holiday-template-select">Holiday Template</label><div className="holiday-template-select-wrap"><select id="holiday-template-select" aria-label="Holiday Template" value={availableHolidayPresets.some((item) => item.id === holidayDraft.presetId) ? holidayDraft.presetId : ''} onChange={(event) => { const preset = availableHolidayPresets.find((item) => item.id === event.target.value); if (preset) setHolidayDraft({ ...holidayDraft, presetId: preset.id, name: preset.title, description: preset.description, color: preset.color }); }}><option value="">เลือกแม่แบบวันหยุด</option>{availableHolidayPresets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}</select>{isAdmin && holidayPresets.length > 0 && <span className="holiday-template-admin-actions"><button type="button" aria-label="แก้ไขแม่แบบที่เลือก" disabled={!holidayDraft.presetId} onClick={() => setPresetDraft(holidayPresets.find((item) => item.id === holidayDraft.presetId))}><Pencil size={12} /></button><button type="button" aria-label="ลบแม่แบบที่เลือก" disabled={!holidayDraft.presetId} onClick={() => { deleteCompanyHolidayPreset(holidayDraft.presetId); setHolidayPresets(readCompanyHolidayPresets()); setHolidayDraft({ ...holidayDraft, presetId: '' }); }}><Trash2 size={12} /></button></span>}</div></div>
          <div className="holiday-form-fields"><label>วันที่วันหยุด<input aria-label="วันที่วันหยุด" type="date" value={holidayDraft.date} onChange={(event) => { const nextDate = event.target.value; const used = holidays.some((holiday) => holiday.id !== holidayDraft.holidayId && holiday.date === nextDate && normalizedHolidayTitle(holiday.name) === normalizedHolidayTitle(holidayPresets.find((preset) => preset.id === holidayDraft.presetId)?.title)); setHolidayDraft({ ...holidayDraft, date: nextDate, presetId: used ? '' : holidayDraft.presetId }); }} required /></label><label>ชื่อวันหยุด<input aria-label="ชื่อวันหยุด" value={holidayDraft.name} onChange={(event) => setHolidayDraft({ ...holidayDraft, name: event.target.value })} placeholder="ชื่อวันหยุด" required /></label></div>
          <div className="holiday-color-controls"><label className="holiday-color-preview" style={{ background: holidayDraft.color }}>สีวันหยุด <input aria-label="สีวันหยุด" type="color" value={holidayDraft.color} onChange={(event) => setHolidayDraft({ ...holidayDraft, color: event.target.value, presetId: '' })} /></label><div className="holiday-recent-colors" aria-label="สีที่ใช้ล่าสุด">{recentHolidayColors.map((color) => <button type="button" key={color} className={`holiday-recent-color ${holidayDraft.color === color ? 'is-selected' : ''}`} aria-label={`เลือกสี ${color}`} style={{ background: color }} onClick={() => setHolidayDraft({ ...holidayDraft, color, presetId: '' })} />)}</div></div>
          <label className="holiday-description-field">รายละเอียด<input aria-label="รายละเอียดวันหยุด" value={holidayDraft.description} onChange={(event) => setHolidayDraft({ ...holidayDraft, description: event.target.value })} placeholder="รายละเอียด (ถ้ามี)" /></label>
          {presetDraft && <div className="holiday-preset-name-entry"><input aria-label="ชื่อ Preset" value={presetDraft.name} onChange={(event) => setPresetDraft({ ...presetDraft, name: event.target.value })} placeholder="ชื่อ Preset" /><button type="button" onClick={() => { const saved = presetDraft.id ? updateCompanyHolidayPreset(presetDraft.id, presetDraft) : addCompanyHolidayPreset(presetDraft); if (saved) { setHolidayPresets(readCompanyHolidayPresets()); setPresetDraft(null); } }}>บันทึก Preset</button></div>}
          <div className="holiday-form-actions"><button type="button" className="btn btn-link" onClick={() => setHolidayDraft(null)}>ยกเลิก</button>{isAdmin && <button type="button" className="calendar-preset-save-link" onClick={() => setPresetDraft({ name: '', title: holidayDraft.name, description: holidayDraft.description, color: holidayDraft.color })}>บันทึก Preset</button>}<button type="submit" className="calendar-holiday-submit">บันทึกวันหยุด</button></div>
        </form>}

        <section className="calendar-personal-events" aria-label="กิจกรรมส่วนตัว">
          <div className="calendar-holiday-heading">กิจกรรมส่วนตัว <button type="button" className="calendar-holiday-add" onClick={() => setPersonalDraft({ date: selectedDateIso, title: '', description: '', color: '#7c3aed' })}><Plus size={14} /> เพิ่มกิจกรรม</button></div>
          {selectedDayPersonalEvents.map((item) => <div className="calendar-personal-event-item" key={item.id} style={{ '--personal-event-color': item.color, '--personal-event-tint': `color-mix(in srgb, ${item.color} 9%, var(--surface))` }}>
            <div><strong>{item.title}</strong><span>{formatDateDisplay(item.date, dateFormat)}{item.description ? ` · ${item.description}` : ''}</span></div>
            <div className="calendar-holiday-actions"><button type="button" aria-label={`แก้ไขกิจกรรม ${item.title}`} onClick={() => setPersonalDraft({ ...item })}><Pencil size={14} /></button><button type="button" aria-label={`ลบกิจกรรม ${item.title}`} onClick={() => { deletePersonalEvent(actorId, item.id); setPersonalEvents(readPersonalEvents(actorId)); }}><Trash2 size={14} /></button></div>
          </div>)}
          {!selectedDayPersonalEvents.length && <div className="calendar-no-holiday">ไม่มีกิจกรรมส่วนตัวในวันนี้</div>}
        </section>
        {personalDraft && <form className="calendar-holiday-form calendar-personal-event-form" onSubmit={(event) => { event.preventDefault(); commitPersonalEvent(); }}>
          <div className="holiday-template-row"><label htmlFor="personal-event-template">Event Preset</label><div className="holiday-template-select-wrap"><select id="personal-event-template" aria-label="Event Preset" value={personalPresets.some((item) => item.id === personalDraft.presetId) ? personalDraft.presetId : ''} onChange={(event) => { const preset = personalPresets.find((item) => item.id === event.target.value); if (preset) setPersonalDraft({ ...personalDraft, title: preset.title, color: preset.color, description: preset.description, date: personalDraft.date, presetId: preset.id }); }}><option value="">{personalPresets.length ? 'เลือก Preset' : 'ยังไม่มี Preset'}</option>{personalPresets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}</select>{personalPresets.length > 0 && <span className="holiday-template-admin-actions"><button type="button" aria-label="แก้ไข Preset ส่วนตัว" disabled={!personalDraft.presetId} onClick={() => setPersonalPresetDraft(personalPresets.find((item) => item.id === personalDraft.presetId))}><Pencil size={12} /></button><button type="button" aria-label="ลบ Preset ส่วนตัว" disabled={!personalDraft.presetId} onClick={() => { const selectedPreset = personalPresets.find((item) => item.id === personalDraft.presetId); if (selectedPreset && window.confirm(`ลบ Preset ${selectedPreset.name}?`)) { deletePersonalEventPreset(actorId, selectedPreset.id); setPersonalPresets(readPersonalEventPresets(actorId)); setPersonalDraft({ ...personalDraft, presetId: '' }); } }}><Trash2 size={12} /></button></span>}</div></div>
          <div className="holiday-form-fields"><label>วันที่กิจกรรม<input aria-label="วันที่กิจกรรม" type="date" value={personalDraft.date} onChange={(event) => setPersonalDraft({ ...personalDraft, date: event.target.value })} required /></label><label>ชื่อกิจกรรม<input aria-label="ชื่อกิจกรรม" value={personalDraft.title} onChange={(event) => setPersonalDraft({ ...personalDraft, title: event.target.value })} placeholder="ชื่อกิจกรรม" required /></label></div>
          <div className="holiday-color-controls"><label className="holiday-color-preview" style={{ background: 'transparent' }}>สี <input aria-label="สีกิจกรรม" type="color" value={personalDraft.color} onChange={(event) => setPersonalDraft({ ...personalDraft, color: event.target.value, presetId: '' })} /></label><div className="holiday-recent-colors" aria-label="สีที่ใช้ล่าสุด">{personalRecentColors.map((color) => <button type="button" key={color} className={`holiday-recent-color ${personalDraft.color === color ? 'is-selected' : ''}`} aria-label={`เลือกสีส่วนตัว ${color}`} style={{ background: color }} onClick={() => setPersonalDraft({ ...personalDraft, color, presetId: '' })} />)}</div></div>
          <label className="holiday-description-field">รายละเอียด<input aria-label="รายละเอียดกิจกรรม" value={personalDraft.description} onChange={(event) => setPersonalDraft({ ...personalDraft, description: event.target.value })} placeholder="รายละเอียด (ถ้ามี)" /></label>
          {personalPresetDraft && <div className="holiday-preset-name-entry"><input aria-label="ชื่อ Preset กิจกรรม" value={personalPresetDraft.name} onChange={(event) => setPersonalPresetDraft({ ...personalPresetDraft, name: event.target.value })} placeholder="ชื่อ Preset" />{personalPresetDraft.id && <><input aria-label="ชื่อแม่แบบกิจกรรม" value={personalPresetDraft.title} onChange={(event) => setPersonalPresetDraft({ ...personalPresetDraft, title: event.target.value })} /><input aria-label="รายละเอียดแม่แบบกิจกรรม" value={personalPresetDraft.description} onChange={(event) => setPersonalPresetDraft({ ...personalPresetDraft, description: event.target.value })} /><input aria-label="สีแม่แบบกิจกรรม" type="color" value={personalPresetDraft.color} onChange={(event) => setPersonalPresetDraft({ ...personalPresetDraft, color: event.target.value })} /></>}<button type="button" onClick={() => { const result = personalPresetDraft.id ? updatePersonalEventPreset(actorId, personalPresetDraft.id, personalPresetDraft) : addPersonalEventPreset(actorId, { ...personalPresetDraft, title: personalDraft.title, color: personalDraft.color, description: personalDraft.description }); if (result) { setPersonalPresets(readPersonalEventPresets(actorId)); setPersonalPresetDraft(null); } }}>บันทึก Preset</button><button type="button" onClick={() => setPersonalPresetDraft(null)}>ยกเลิก</button></div>}
          <div className="holiday-form-actions"><button type="button" className="btn btn-link" onClick={() => setPersonalDraft(null)}>ยกเลิก</button><button type="button" className="calendar-preset-save-link" onClick={() => setPersonalPresetDraft({ name: '', title: personalDraft.title, color: personalDraft.color, description: personalDraft.description })}>บันทึก Preset</button><button type="submit" className="calendar-holiday-submit">บันทึก</button></div>
        </form>}
        {/* รายการงานในวันที่เลือก */}
        <div className="selected-tasks-container">
          {selectedDayTasks.length > 0 ? (
            <div className="d-flex flex-column gap-1">
              <div className="text-muted small fw-medium d-flex align-items-center gap-1 mb-1">
                <CircleAlert size={13} className="text-primary" />
                <span>งานที่มีกำหนดส่งในวันนี้ ({selectedDayTasks.length} รายการ):</span>
              </div>
              {selectedDayTasks.map((task) => (
                <div key={task.id} className="calendar-task-item d-flex justify-content-between align-items-center" onClick={() => setSelectedTask(task)} style={{cursor:'pointer'}}>
                  <div className="d-flex flex-column text-truncate me-2">
                    <span className="calendar-task-title text-truncate">{task.title}</span>
                    <span className="calendar-task-project text-muted small text-truncate">
                      {task.projectName}
                    </span>
                  </div>
                  <span
                    className={`badge ${task.priority === 'urgent' ? 'bg-danger' : task.status === 'completed' ? 'bg-success' : 'bg-primary'} calendar-task-badge`}
                  >
                    {taskStatusLabel(task.status)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="no-tasks-state text-muted small py-1 d-flex align-items-center gap-2">
              <CircleCheck size={14} className="text-success" />
              <span>ไม่มีกำหนดส่งงานในวันนี้</span>
            </div>
          )}
        </div>
      </div>

      {selectedTask && (
        <Modal show onHide={() => setSelectedTask(null)} centered>
          <Modal.Header closeButton>
            <Modal.Title className="h5 fw-bold text-ink">รายละเอียดงาน</Modal.Title>
          </Modal.Header>
          <Modal.Body className="p-4">
            <div className="mb-3">
              <span className="small text-muted d-block mb-1">ชื่องาน</span>
              <h5 className="fw-semibold text-ink">{selectedTask.title}</h5>
            </div>
            <div className="mb-3">
              <span className="small text-muted d-block mb-1">โปรเจกต์ต้นสังกัด</span>
              <div className="fw-medium text-ink">{selectedTask.projectName}</div>
            </div>
            <div className="mb-2">
              <span className="small text-muted d-block mb-1">กำหนดส่ง</span>
              <span className="small text-ink">{formatDateDisplay(selectedTask.dueDate, dateFormat)}</span>
            </div>
            <div className="mb-2">
              <span className="small text-muted d-block mb-1">สถานะ</span>
              <span className="small text-ink">{taskStatusLabel(selectedTask.status)}</span>
            </div>
          </Modal.Body>
          <Modal.Footer>
            <Button variant="outline-secondary" size="sm" onClick={() => setSelectedTask(null)}>ปิดหน้าต่าง</Button>
          </Modal.Footer>
        </Modal>
      )}
    </div>
  );
}
