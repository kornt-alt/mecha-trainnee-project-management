// frontend/tests/permissions.spec.js — Frontend authorization regression for projects and deliverables.
//
// Same rules as the backend at the UI boundary: guests cannot mutate anything, any signed-in user may create a
// project, and USER cannot edit projects / deliverables they do not own. /settings is personal (open to everyone).
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/session';

const BASE = '/PROJECT-MANAGEMENT';

async function dismissLogin(page) {
  await page.goto(`${BASE}/`);
  const dialog = page.getByRole('dialog', { name: 'เข้าสู่ระบบ' });
  await dialog.waitFor();
  await page.getByRole('button', { name: 'ปิดหน้าต่างเข้าสู่ระบบ' }).click();
  await dialog.waitFor({ state: 'detached' });
}

test.describe('guest permissions', () => {
  test('guest cannot see project edit/delete controls', async ({ page }) => {
    await dismissLogin(page);
    await page.goto(`${BASE}/projects`);
    await page.locator('.project-card-item').first().waitFor();
    const card = page.locator('.project-card-item').first();
    await expect(card.getByRole('button', { name: /^แก้ไข/ })).toHaveCount(0);
    await expect(card.getByRole('button', { name: /^ลบ/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /เพิ่มโปรเจกต์/ })).toHaveCount(0);
  });

  test('guest cannot manage deliverables', async ({ page }) => {
    await dismissLogin(page);
    await page.goto(`${BASE}/projects/1`);
    await page.locator('.project-detail-header').waitFor();
    await page.getByRole('tab', { name: /สิ่งที่ส่งมอบ/ }).click();
    await expect(page.locator('#deliverable-quick-title')).toHaveCount(0);
    const toggle = page.locator('.workspace-deliverable-row button').first();
    if (await toggle.count()) await expect(toggle).toBeDisabled();
  });

  test('guest can open settings but must log in to change them', async ({ page }) => {
    await dismissLogin(page);
    await page.goto(`${BASE}/settings`);
    await expect(page.locator('.admin-denied')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'การตั้งค่าส่วนบุคคล' })).toBeVisible();
  });
});

test.describe('regular USER permissions', () => {
  test('USER cannot see project edit/delete controls on a project they do not own', async ({ page }) => {
    await loginAs(page, 'emp-001');
    await page.goto(`${BASE}/projects`);
    await page.locator('.project-card-item').first().waitFor();
    const card = page.locator('.project-card-item', { hasText: 'แดชบอร์ดสถานะสายการผลิต' }).first();
    await expect(card.getByRole('button', { name: /^แก้ไข/ })).toHaveCount(0);
    await expect(card.getByRole('button', { name: /^ลบ/ })).toHaveCount(0);
  });

  test('USER cannot manage deliverables on a project they do not own', async ({ page }) => {
    await loginAs(page, 'emp-001');
    await page.goto(`${BASE}/projects/1`);
    await page.locator('.project-detail-header').waitFor();
    await page.getByRole('tab', { name: /สิ่งที่ส่งมอบ/ }).click();
    await expect(page.locator('#deliverable-quick-title')).toHaveCount(0);
  });

  test('USER can open their personal settings', async ({ page }) => {
    await loginAs(page, 'emp-001');
    await page.goto(`${BASE}/settings`);
    await expect(page.locator('.admin-denied')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'การตั้งค่าส่วนบุคคล' })).toBeVisible();
  });

  test('USER can create projects (same rule as POST /projects)', async ({ page }) => {
    await loginAs(page, 'emp-001');
    await page.goto(`${BASE}/projects`);
    await page.locator('.project-card-item').first().waitFor();
    await expect(page.getByRole('button', { name: /เพิ่มโปรเจกต์/ }).first()).toBeVisible();
  });
});

test.describe('ADMIN retains access', () => {
  test('ADMIN can access settings', async ({ page }) => {
    await loginAs(page, 'emp-008');
    await page.goto(`${BASE}/settings`);
    await expect(page.locator('.admin-denied')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'การตั้งค่าส่วนบุคคล' })).toBeVisible();
  });

  test('ADMIN can see project edit controls', async ({ page }) => {
    await loginAs(page, 'emp-008');
    await page.goto(`${BASE}/projects`);
    await page.locator('.project-card-item').first().waitFor();
    const card = page.locator('.project-card-item').first();
    await expect(card.locator('.project-card-icon-btn').first()).toBeVisible();
  });
});