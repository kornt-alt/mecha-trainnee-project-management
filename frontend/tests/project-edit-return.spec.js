// frontend/tests/project-edit-return.spec.js — Regression: saving a project edit must return to the workspace it came from.
//
// Covers the real user path (switch identity → edit from workspace → save), where the Projects list consumes
// a one-shot navigation state. A stale-location effect must not navigate back to /projects after the save.
import { test, expect } from '@playwright/test';
import { loginAs, switchUser } from './helpers/session';

test('saving a project edit after switching users stays on the workspace', async ({ page }) => {
  await loginAs(page, 'emp-001');
  await page.goto('/PROJECT-MANAGEMENT/projects/1');
  await expect(page.locator('.project-detail-header')).toBeVisible();

  await switchUser(page, 'emp-008');
  await expect(page.locator('.project-detail-header')).toBeVisible();

  await page.getByRole('button', { name: /แก้ไขโปรเจกต์/ }).first().click();
  const dialog = page.getByRole('dialog').last();
  await expect(dialog).toBeVisible();
  await dialog.getByLabel(/งบประมาณ \(บาท\)/).fill('100000');
  await dialog.getByRole('button', { name: 'บันทึก' }).click();

  await expect(page).toHaveURL(/\/projects\/1$/);
  await expect(page.locator('.project-detail-header')).toBeVisible();
  await expect(page.locator('section[aria-labelledby="project-budget-title"]')).toContainText('100,000 ฿');
});
