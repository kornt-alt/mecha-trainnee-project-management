// frontend/src/components/common/Icons.js — Lucide-style SVG Icons (zero external dependencies)
import React from 'react';

function createIcon(svgContent, displayName) {
  const Icon = ({ size = 18, strokeWidth = 2, className = '', color = 'currentColor', style, ...props }) => (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`lucide-icon ${className}`.trim()}
      style={{ display: 'inline-block', verticalAlign: 'middle', flexShrink: 0, ...style }}
      aria-hidden="true"
      {...props}
    >
      {svgContent}
    </svg>
  );
  Icon.displayName = displayName;
  return Icon;
}

// 1. House (หน้าหลัก)
export const House = createIcon(
  <>
    <path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" />
    <path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </>,
  'House'
);

// 2. Folder (โปรเจกต์)
export const Folder = createIcon(
  <>
    <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 8 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
  </>,
  'Folder'
);

// 2.1 FolderKanban (โปรเจกต์ทั้งหมด / บอร์ดโปรเจกต์)
export const FolderKanban = createIcon(
  <>
    <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 8 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z" />
    <path d="M8 10v4" />
    <path d="M12 10v2" />
    <path d="M16 10v4" />
  </>,
  'FolderKanban'
);

// 2.2 ClipboardCheck (รอการตรวจสอบ / รีวิว)
export const ClipboardCheck = createIcon(
  <>
    <rect width="8" height="4" x="8" y="2" rx="1" ry="1" />
    <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
    <path d="m9 14 2 2 4-4" />
  </>,
  'ClipboardCheck'
);

// 2.3 CalendarClock (ใกล้ถึงกำหนดส่ง)
export const CalendarClock = createIcon(
  <>
    <path d="M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5" />
    <path d="M16 2v4" />
    <path d="M8 2v4" />
    <path d="M3 10h5" />
    <circle cx="17" cy="17" r="5" />
    <path d="M17 15v2h2" />
  </>,
  'CalendarClock'
);

// 3. ClipboardList (ตารางงาน / รายการงาน)
export const ClipboardList = createIcon(
  <>
    <rect width="8" height="4" x="8" y="2" rx="1" ry="1" />
    <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
    <path d="M12 11h4" />
    <path d="M12 16h4" />
    <path d="M8 11h.01" />
    <path d="M8 16h.01" />
  </>,
  'ClipboardList'
);

// 4. ChartNoAxesColumn (รายงาน)
export const ChartNoAxesColumn = createIcon(
  <>
    <line x1="18" x2="18" y1="20" y2="10" />
    <line x1="12" x2="12" y1="20" y2="4" />
    <line x1="6" x2="6" y1="20" y2="14" />
  </>,
  'ChartNoAxesColumn'
);

// 5. Settings (ตั้งค่า)
export const Settings = createIcon(
  <>
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </>,
  'Settings'
);

// 6. Clock (เวลา / กำหนดส่ง)
export const Clock = createIcon(
  <>
    <circle cx="12" cy="12" r="10" />
    <polyline points="12 6 12 12 16 14" />
  </>,
  'Clock'
);

// 7. UserRound (ผู้ใช้)
export const UserRound = createIcon(
  <>
    <circle cx="12" cy="8" r="5" />
    <path d="M20 21a8 8 0 0 0-16 0" />
  </>,
  'UserRound'
);

// 8. CalendarDays (กำหนดส่ง / วันที่)
export const CalendarDays = createIcon(
  <>
    <path d="M8 2v4" />
    <path d="M16 2v4" />
    <rect width="18" height="18" x="3" y="4" rx="2" />
    <path d="M3 10h18" />
    <path d="M8 14h.01" />
    <path d="M12 14h.01" />
    <path d="M16 14h.01" />
    <path d="M8 18h.01" />
    <path d="M12 18h.01" />
    <path d="M16 18h.01" />
  </>,
  'CalendarDays'
);

// 9. CircleCheck (งานเสร็จแล้ว)
export const CircleCheck = createIcon(
  <>
    <circle cx="12" cy="12" r="10" />
    <path d="m9 12 2 2 4-4" />
  </>,
  'CircleCheck'
);

// 10. CircleAlert (งานที่ยังไม่เสร็จ / งานเร่งด่วน)
export const CircleAlert = createIcon(
  <>
    <circle cx="12" cy="12" r="10" />
    <line x1="12" x2="12" y1="8" y2="12" />
    <line x1="12" x2="12.01" y1="16" y2="16" />
  </>,
  'CircleAlert'
);

// 11. ChartPie (ความคืบหน้า)
export const ChartPie = createIcon(
  <>
    <path d="M21 12c.552 0 1.005-.449.95-.998a10 10 0 0 0-8.953-8.951c-.55 -.055-.997.398-.997.95V12z" />
    <path d="M21.21 15.89A10 10 0 1 1 8 2.83" />
  </>,
  'ChartPie'
);

// 12. Bell (การแจ้งเตือน)
export const Bell = createIcon(
  <>
    <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
    <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
  </>,
  'Bell'
);

// 13. ChevronDown
export const ChevronDown = createIcon(
  <>
    <path d="m6 9 6 6 6-6" />
  </>,
  'ChevronDown'
);

// 14. ChevronRight
export const ChevronRight = createIcon(
  <>
    <path d="m9 18 6-6-6-6" />
  </>,
  'ChevronRight'
);

// ChevronLeft
export const ChevronLeft = createIcon(
  <>
    <path d="m15 18-6-6 6-6" />
  </>,
  'ChevronLeft'
);

// ChevronUp
export const ChevronUp = createIcon(
  <>
    <path d="m18 15-6-6-6 6" />
  </>,
  'ChevronUp'
);

// 15. ExternalLink
export const ExternalLink = createIcon(
  <>
    <path d="M15 3h6v6" />
    <path d="M10 14 21 3" />
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
  </>,
  'ExternalLink'
);

// 16. LogOut
export const LogOut = createIcon(
  <>
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
    <polyline points="16 17 21 12 16 7" />
    <line x1="21" x2="9" y1="12" y2="12" />
  </>,
  'LogOut'
);

// 17. Eye (ดูรายละเอียด)
export const Eye = createIcon(
  <>
    <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
    <circle cx="12" cy="12" r="3" />
  </>,
  'Eye'
);

// 18. Activity (กิจกรรมล่าสุด)
export const Activity = createIcon(
  <>
    <path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 3.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.48 13H2" />
  </>,
  'Activity'
);

// 19. Check
export const Check = createIcon(
  <>
    <polyline points="20 6 9 17 4 12" />
  </>,
  'Check'
);

// 19.1 Search (ค้นหา)
export const Search = createIcon(
  <>
    <circle cx="11" cy="11" r="8" />
    <path d="m21 21-4.3-4.3" />
  </>,
  'Search'
);

// 20. Filter
export const Filter = createIcon(
  <>
    <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
  </>,
  'Filter'
);

// 21. Layers (ระบบ / โครงสร้าง)
export const Layers = createIcon(
  <>
    <polygon points="12 2 2 7 12 12 22 7 12 2" />
    <polyline points="2 17 12 22 22 17" />
    <polyline points="2 12 12 17 22 12" />
  </>,
  'Layers'
);

// 22. Info
export const Info = createIcon(
  <>
    <circle cx="12" cy="12" r="10" />
    <path d="M12 16v-4" />
    <path d="M12 8h.01" />
  </>,
  'Info'
);

// 23. ArrowUpRight
export const ArrowUpRight = createIcon(
  <>
    <line x1="7" x2="17" y1="17" y2="7" />
    <polyline points="7 7 17 7 17 17" />
  </>,
  'ArrowUpRight'
);

// 24. Plus (เพิ่ม)
export const Plus = createIcon(
  <>
    <line x1="12" y1="5" x2="12" y2="19" />
    <line x1="5" y1="12" x2="19" y2="12" />
  </>,
  'Plus'
);

// 25. X (ปิด / ยกเลิก)
export const X = createIcon(
  <>
    <line x1="18" y1="6" x2="6" y2="18" />
    <line x1="6" y1="6" x2="18" y2="18" />
  </>,
  'X'
);

// Aliases for common icon naming conventions
// 28. MoreVertical (เมนูแถว เพิ่มเติม)
export const MoreVertical = createIcon(
  <>
    <circle cx="12" cy="5" r="1" />
    <circle cx="12" cy="12" r="1" />
    <circle cx="12" cy="19" r="1" />
  </>,
  'MoreVertical'
);

// 29. Pencil (แก้ไข)
export const Pencil = createIcon(
  <>
    <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.587a.5.5 0 0 0 .62.62l4.587-1.321a2 2 0 0 0 .83-.5z" />
    <path d="m15 5 4 4" />
  </>,
  'Pencil'
);

// 30. Trash2 (ลบ)
export const Trash2 = createIcon(
  <>
    <path d="M3 6h18" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
    <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    <line x1="10" x2="10" y1="11" y2="17" />
    <line x1="14" x2="14" y1="11" y2="17" />
  </>,
  'Trash2'
);

export const CheckCircle2 = CircleCheck;
export const AlertCircle = CircleAlert;

// 31. FolderPlus
export const FolderPlus = createIcon(
  <>
    <path d="M12 10v6M9 13h6" />
    <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 8 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
  </>,
  'FolderPlus'
);

// 32. User
export const User = createIcon(
  <>
    <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
    <circle cx="12" cy="7" r="4" />
  </>,
  'User'
);

// 33. Users
export const Users = createIcon(
  <>
    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
    <circle cx="9" cy="7" r="4" />
    <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
    <path d="M16 3.13a4 4 0 0 1 0 7.75" />
  </>,
  'Users'
);

// 34. Calendar
export const Calendar = createIcon(
  <>
    <path d="M8 2v4M16 2v4" />
    <rect width="18" height="18" x="3" y="4" rx="2" />
    <path d="M3 10h18" />
  </>,
  'Calendar'
);

// 35. Sliders
export const Sliders = createIcon(
  <>
    <line x1="4" x2="4" y1="21" y2="14" />
    <line x1="4" x2="4" y1="10" y2="3" />
    <line x1="12" x2="12" y1="21" y2="12" />
    <line x1="12" x2="12" y1="8" y2="3" />
    <line x1="20" x2="20" y1="21" y2="16" />
    <line x1="20" x2="20" y1="12" y2="3" />
    <line x1="1" x2="7" y1="14" y2="14" />
    <line x1="9" x2="15" y1="8" y2="8" />
    <line x1="17" x2="23" y1="16" y2="16" />
  </>,
  'Sliders'
);

// 36. LayoutGrid
export const LayoutGrid = createIcon(
  <>
    <rect width="7" height="7" x="3" y="3" rx="1" />
    <rect width="7" height="7" x="14" y="3" rx="1" />
    <rect width="7" height="7" x="14" y="14" rx="1" />
    <rect width="7" height="7" x="3" y="14" rx="1" />
  </>,
  'LayoutGrid'
);

// 37. CheckSquare
export const CheckSquare = createIcon(
  <>
    <path d="m9 11 3 3L22 4" />
    <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
  </>,
  'CheckSquare'
);

// 38. LayoutDashboard (บอร์ด / แดชบอร์ด — เส้นตัดกลางแบ่งพื้นที่ออกเป็นสี่ส่วน)
export const LayoutDashboard = createIcon(
  <>
    <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
    <path d="M3 9h18" />
    <path d="M9 3v18" />
  </>,
  'LayoutDashboard'
);

// 39. FileText
export const FileText = createIcon(
  <>
    <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
    <path d="M14 2v4a2 2 0 0 0 2 2h4" />
    <path d="M10 9H8" />
    <path d="M16 13H8" />
    <path d="M16 17H8" />
  </>,
  'FileText'
);

// 39. Sparkles
export const Sparkles = createIcon(
  <>
    <path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z" />
    <path d="M5 3v4" />
    <path d="M19 17v4" />
    <path d="M3 5h4" />
    <path d="M17 19h4" />
  </>,
  'Sparkles'
);

// 40. List (มุมมองตาราง / รายการ)
export const List = createIcon(
  <>
    <line x1="8" x2="21" y1="6" y2="6" />
    <line x1="8" x2="21" y1="12" y2="12" />
    <line x1="8" x2="21" y1="18" y2="18" />
    <line x1="3" x2="3.01" y1="6" y2="6" />
    <line x1="3" x2="3.01" y1="12" y2="12" />
    <line x1="3" x2="3.01" y1="18" y2="18" />
  </>,
  'List'
);

// 41. MapOutline (มินิแมป / แผนที่ — ชื่อ Map ชนกับ global built-in จึงเติมต่อท้าย)
export const MapOutline = createIcon(
  <>
    <polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21" />
    <line x1="9" y1="3" x2="9" y2="18" />
    <line x1="15" y1="6" x2="15" y2="21" />
  </>,
  'MapOutline'
);

// 42. Maximize (ขยาย / พอดีจอ)
export const Maximize = createIcon(
  <>
    <path d="M15 3h6v6" />
    <path d="M9 21H3v-6" />
    <path d="M21 3l-7 7" />
    <path d="M3 21l7-7" />
  </>,
  'Maximize'
);

// 43. Minus (ลบ / ย่อ)
export const Minus = createIcon(
  <line x1="5" y1="12" x2="19" y2="12" />,
  'Minus'
);

