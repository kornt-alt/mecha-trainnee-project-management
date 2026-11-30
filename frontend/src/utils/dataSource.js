// frontend/src/utils/dataSource.js — เลือกแหล่งข้อมูลของทั้งแอป: mock (ค่าเริ่มต้น) หรือ api (backend จริง)
//
// ตั้งตอน build / start เท่านั้น: REACT_APP_DATA_SOURCE=api npm run build  (CRA ฝังค่าลง bundle ตอน build)
// ⚠️ อย่าเขียนค่านี้ลงไฟล์ .env* ใน repo — Playwright เปิด npm start แล้วคาดว่าเป็น mock (เทสทั้งชุดอิงข้อมูล mock)
// โหมด api: login จริง (POST /auth/login) · ข้อมูลโหลดจาก server หลัง login · ทุกการแก้ส่งไป server (context/apiSync.js)
export const DATA_SOURCE = process.env.REACT_APP_DATA_SOURCE === 'api' ? 'api' : 'mock';
export const isApiMode = DATA_SOURCE === 'api';
