// Browser coverage for per-user personal calendar entries and assigned task integration.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/session';

const CALENDAR_KEY = (id) => `mecha.personal-calendar.v1.${encodeURIComponent(id)}`;
const HOLIDAY_KEY = 'mecha.company-holidays.v1';
const openCalendar = async (page) => {
  await page.locator('.header-clock-btn').click();
  await expect(page.getByRole('dialog', { name: 'ปฏิทินระบุวันและเวลา' })).toBeVisible();
};
const chooseMonth = async (page, month) => {
  await page.locator('.calendar-month-title-btn').click();
  await page.getByRole('button', { name: month, exact: true }).click();
};
const selectDay = async (page, day) => page.locator('.calendar-day-btn').filter({ has: page.locator('.day-number', { hasText: new RegExp(`^${day}$`) }) }).first().click();
const fillEvent = async (page, { title, date, description, color }) => {
  await page.getByLabel('ชื่อกิจกรรม').fill(title);
  await page.getByLabel('วันที่กิจกรรม').fill(date);
  await page.getByLabel('รายละเอียดกิจกรรม').fill(description);
  await page.getByLabel('สีกิจกรรม').fill(color);
};

test('personal event CRUD, color persistence, and isolation between existing users', async ({ page }) => {
  await loginAs(page, 'emp-009');
  await page.goto('/PROJECT-MANAGEMENT/');
  await openCalendar(page);
  await selectDay(page, 5);
  await page.getByRole('button', { name: 'เพิ่มกิจกรรม' }).click();
  await fillEvent(page, { title: 'Personal appointment', date: '2026-12-05', description: 'Initial note', color: '#123456' });
  await page.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await expect(page.locator('.calendar-personal-event-item')).toContainText('Personal appointment');
  await expect.poll(async () => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '[]'), CALENDAR_KEY('emp-009')))
    .toContainEqual(expect.objectContaining({ title: 'Personal appointment', date: '2026-12-05', description: 'Initial note', color: '#123456' }));

  await page.getByRole('button', { name: 'แก้ไขกิจกรรม Personal appointment' }).click();
  await fillEvent(page, { title: 'Updated appointment', date: '2026-12-06', description: 'Updated note', color: '#abcdef' });
  await page.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await expect.poll(async () => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '[]'), CALENDAR_KEY('emp-009')))
    .toContainEqual(expect.objectContaining({ title: 'Updated appointment', date: '2026-12-06', description: 'Updated note', color: '#abcdef' }));
  await page.reload();
  await openCalendar(page);
  await selectDay(page, 6);
  await expect(page.locator('.calendar-personal-event-item')).toContainText('Updated appointment');

  await page.getByRole('button', { name: 'ลบกิจกรรม Updated appointment' }).click();
  await expect.poll(async () => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '[]'), CALENDAR_KEY('emp-009')))
    .not.toContainEqual(expect.objectContaining({ title: 'Updated appointment' }));

  await loginAs(page, 'emp-002');
  await page.goto('/PROJECT-MANAGEMENT/');
  await openCalendar(page);
  await selectDay(page, 6);
  await expect(page.locator('.calendar-personal-event-item').filter({ hasText: 'Updated appointment' })).toHaveCount(0);
  const secondUserEvents = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '[]'), CALENDAR_KEY('emp-002'));
  expect(secondUserEvents).toEqual([]);
});

test('assigned due task opens task detail and personal events, tasks, and holidays appear compact and expanded', async ({ page }) => {
  await loginAs(page, 'emp-009');
  await page.addInitScript(({ eventKey, holidayKey }) => {
    localStorage.setItem(eventKey, JSON.stringify([{ id: 'e2e-personal', title: 'Calendar personal', date: '2026-12-05', description: '', color: '#ff00aa' }]));
    localStorage.setItem(holidayKey, JSON.stringify([{ id: 'e2e-holiday', name: 'Calendar holiday', date: '2026-12-05', description: '' }]));
  }, { eventKey: CALENDAR_KEY('emp-009'), holidayKey: HOLIDAY_KEY });
  await page.goto('/PROJECT-MANAGEMENT/');
  await openCalendar(page);
  const fifth = page.locator('.calendar-day-btn').filter({ has: page.locator('.day-number', { hasText: /^5$/ }) }).first();
  await expect(fifth.locator('.task-indicator-dot')).toBeVisible();
  await expect(fifth.locator('.holiday-indicator-dot')).toBeVisible();
  await expect(fifth.locator('.personal-event-indicator-dot')).toBeVisible();
  await selectDay(page, 5);
  await expect(page.locator('.calendar-personal-event-item')).toContainText('Calendar personal');
  await expect(page.locator('.calendar-holiday-item')).toContainText('Calendar holiday');
  await expect(page.locator('.calendar-task-item')).toContainText('เขียนคู่มือการใช้งาน');
  await page.locator('.calendar-task-item').filter({ hasText: 'เขียนคู่มือการใช้งาน' }).click();
  const taskDialog = page.getByRole('dialog').filter({ hasText: 'รายละเอียดงาน' });
  await expect(taskDialog).toContainText('รายละเอียดงาน');
  await expect(taskDialog).toContainText('เขียนคู่มือการใช้งาน');
  await page.getByRole('button', { name: 'ปิดหน้าต่าง' }).click();

  await page.getByRole('button', { name: 'ขยายปฏิทิน' }).click();
  await expect(page.locator('.calendar-dropdown-menu')).toHaveClass(/calendar-expanded/);
  await expect(page.locator('.calendar-personal-event-item')).toContainText('Calendar personal');
  await expect(page.locator('.calendar-holiday-item')).toContainText('Calendar holiday');
  await expect(page.locator('.calendar-task-item')).toContainText('เขียนคู่มือการใช้งาน');
});
