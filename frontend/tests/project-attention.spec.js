// Verifies Workspace attention counts, labels and navigation through the real task form.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/session';

test.use({ timezoneId: 'Asia/Bangkok' });

test('attention shows all classified tasks and opens the selected project task', async ({ page }) => {
  await loginAs(page, 'emp-008');
  await page.clock.setFixedTime(new Date('2026-12-07T18:00:00Z'));
  await page.goto('/PROJECT-MANAGEMENT/projects/1');

  for (const [title, date] of [
    ['Attention today', '2026-12-08'],
    ['Attention later', '2026-12-10'],
    ['Attention outside window', '2026-12-16'],
  ]) {
    await page.getByRole('tab', { name: /^งาน/ }).click();
    await page.getByRole('button', { name: 'เพิ่มงาน', exact: true }).click();
    const form = page.getByRole('dialog');
    await form.locator('#workspace-task-title').fill(title);
    await form.locator('#workspace-task-reviewer').selectOption('emp-008');
    await form.locator('#workspace-task-due').fill(date);
    await form.getByRole('button', { name: 'สร้างงาน' }).click();
    await expect(form).toBeHidden();
  }

  await page.getByRole('tab', { name: /^ภาพรวม/ }).click();
  const panel = page.getByRole('region', { name: 'งานที่ต้องติดตาม' });
  const rows = panel.locator('.project-detail-attention-row');
  const kpi = page.locator('.project-detail-kpi').filter({ has: page.getByRole('heading', { name: 'งานที่ต้องติดตาม', exact: true }) });
  await expect(kpi.locator('.project-detail-kpi-value')).toHaveText('7 รายการ');
  await expect(rows).toHaveCount(7);
  await expect(rows.locator('strong')).toHaveText([
    'พัฒนาหน้าสรุปยอดผลิตรายวัน', 'พัฒนาระบบแจ้งเตือนเครื่องหยุด',
    'ทดสอบการใช้งานร่วมกับสายการผลิตจริง', 'เขียนคู่มือการใช้งาน',
    'Attention today', 'Attention later', 'อบรมผู้ใช้งานและส่งมอบ',
  ]);
  await expect(rows.filter({ hasText: 'Attention today' })).toContainText('ใกล้ครบกำหนด');
  await expect(rows.filter({ hasText: 'Attention today' })).toContainText('ครบกำหนดวันนี้');
  await rows.filter({ hasText: 'Attention today' }).click();
  await expect(page.locator('.workspace-task-detail').getByRole('heading', { name: 'Attention today' })).toBeVisible();
  await page.locator('.project-detail-breadcrumb a').click();
  await page.locator('.project-card-navigation-link[href$="/projects/3"]').click();
  await expect(page.getByRole('region', { name: 'งานที่ต้องติดตาม' })).toBeVisible();
  await expect(page.getByText('Attention today', { exact: true })).toHaveCount(0);
});
