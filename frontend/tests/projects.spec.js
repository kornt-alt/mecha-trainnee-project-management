import { test, expect } from '@playwright/test';
import { loginAs, switchUser } from './helpers/session';

const PROJECT_URL = '/PROJECT-MANAGEMENT/projects';

// เปิดหน้า Projects และบังคับให้ใช้ Mock Data
test.beforeEach(async ({ page }) => {
  await loginAs(page);
  await page.route('**/PROJECT-MANAGEMENT/api/projects**', async (route) => {
    const type = route.request().resourceType();

    if (type === 'fetch' || type === 'xhr') {
      await route.abort();
    } else {
      await route.continue();
    }
  });

  await page.goto(PROJECT_URL);

  await expect(
    page.getByRole('button', { name: /เพิ่มโปรเจกต์/ }).first()
  ).toBeVisible();
  // emp-001 (USER) เห็นเฉพาะโปรเจกต์ public 3 อัน — private 6–7 ไม่ใช่ของเขา (utils/access.js)
  await expect(page.locator('.project-card-item')).toHaveCount(3);
});

// Helper: เปิด Modal เพิ่มโปรเจกต์ (ฟอร์มหน้าเดียว)
async function openAddModal(page) {
  await page
    .getByRole('button', { name: /เพิ่มโปรเจกต์/ })
    .first()
    .click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('เพิ่มโปรเจกต์ใหม่')).toBeVisible();
  return dialog;
}

async function openWorkspaceProject(page, projectId) {
  const target = `/projects/${projectId}`;
  if (new URL(page.url()).pathname.endsWith(target)) return;

  if (new URL(page.url()).pathname.includes('/projects/')) {
    await page.locator('.project-detail-breadcrumb a').click();
    // จำนวนโปรเจกต์ขึ้นกับสิทธิ์ของผู้ใช้ตอนนั้น (ADMIN เห็น private ด้วย) — รอแค่ให้รายการโหลด
    await expect(page.locator('.project-card-item').first()).toBeVisible();
  }

  const projectLinks = page.locator('.project-card-navigation-link');
  const hrefs = await projectLinks.evaluateAll((links) => links.map((link) => link.getAttribute('href')));
  const index = hrefs.findIndex((href) => href && href.endsWith(target));
  if (index < 0) throw new Error(`Project ${projectId} is not available in the project list`);
  await projectLinks.nth(index).click();
}

async function createWorkspaceTask(page, {
  projectId = 1,
  title,
  assigneeId = 'emp-008',
  reviewerId = 'emp-009',
  collaborators = [],
  priority = 'medium',
  actorId = 'emp-008',
  dueDate = '2026-12-20',
  startDate, // optional 'YYYY-MM-DD'; unset means form default
  size = null, // 'เล็ก' | 'กลาง' | 'ใหญ่' (ไม่ส่ง = ค่าเริ่มต้นกลาง)
} = {}) {
  await openWorkspaceProject(page, projectId);
  await switchUser(page, actorId);
  await page.getByRole('tab', { name: /^ทีม/ }).click();
  const memberSelect = page.getByLabel('เลือกสมาชิกเพื่อเพิ่ม');
  if (await memberSelect.locator(`option[value="${reviewerId}"]`).count()) {
    const reviewerName = (await memberSelect.locator(`option[value="${reviewerId}"]`).textContent()).trim().split(' — ')[0];
    await memberSelect.selectOption(reviewerId);
    await page.getByRole('button', { name: 'เพิ่มเข้าทีม' }).click();
    await expect(page.locator('.workspace-member-row').filter({ hasText: reviewerName })).toBeVisible();
  }
  await page.getByRole('tab', { name: /^งาน/ }).click();
  await page.getByRole('button', { name: 'เพิ่มงาน', exact: true }).click();
  const dialog = page.getByRole('dialog').last();
  await dialog.locator('#workspace-task-title').fill(title);
  await dialog.locator('#workspace-task-assignee').selectOption(assigneeId);
  await dialog.locator('#workspace-task-reviewer').selectOption(reviewerId);
  if (collaborators.length) await dialog.locator('#workspace-task-collaborators').selectOption(collaborators);
  await dialog.locator('#workspace-task-priority').selectOption(priority);
  await dialog.locator('#workspace-task-due').fill(dueDate);
  if (startDate) await dialog.locator('#workspace-task-start').fill(startDate);
  if (size) await dialog.getByRole('group', { name: 'ขนาดงาน' }).getByRole('button', { name: new RegExp(`^${size}`) }).click();
  await dialog.getByRole('button', { name: 'สร้างงาน' }).click();
  const taskRow = page.locator('.project-tasks-row').filter({ hasText: title });
  await expect(taskRow).toBeVisible();
  return taskRow;
}

async function addWorkspaceMember(page, projectId, memberId, ownerId = 'emp-008') {
  await openWorkspaceProject(page, projectId);
  await switchUser(page, ownerId);
  await page.getByRole('tab', { name: /^ทีม/ }).click();
  const existingMember = page.locator(`.workspace-member-row .project-detail-avatar[data-person-id="${memberId}"]`);
  if (await existingMember.count()) return;
  const memberSelect = page.getByLabel('เลือกสมาชิกเพื่อเพิ่ม');
  await memberSelect.selectOption(memberId);
  const memberName = (await memberSelect.locator('option:checked').textContent()).trim().split(' — ')[0];
  await page.getByRole('button', { name: 'เพิ่มเข้าทีม' }).click();
  await expect(page.locator('.workspace-member-row').filter({ hasText: memberName })).toBeVisible();
}

// ฟิลด์ที่ใช้นาน ๆ ครั้งในฟอร์มงานพับไว้ใต้ "ตัวเลือกเพิ่มเติม" (UX-04) — เปิดก่อนกรอก
async function openMoreTaskOptions(dialog) {
  const more = dialog.locator('details.workspace-task-more');
  if (!(await more.evaluate((element) => element.open))) await more.locator('summary').click();
}

function getWorkspaceTaskDetail(page) {
  return page.locator('.workspace-task-detail');
}

function getWorkspaceTaskAction(page) {
  return page.locator('.workspace-task-action-panel');
}

async function confirmWorkspaceTaskAction(page) {
  await getWorkspaceTaskAction(page).getByRole('button', { name: 'ยืนยัน' }).click();
}

// ─────────────────────────────────────────────────────────────────────────────
// ฟอร์มโปรเจกต์ (หน้าเดียว — เดิมมีโหมดแบบขั้นตอน 3 สเต็ปกับหน้าเดียว ตัดเหลือแบบเดียวใน UX-05)
// ─────────────────────────────────────────────────────────────────────────────

// Test 1: เปิดและปิด Modal เพิ่มโปรเจกต์ได้
test('เปิดและปิด Modal เพิ่มโปรเจกต์ได้', async ({ page }) => {
  const dialog = await openAddModal(page);

  await dialog
    .getByRole('button', { name: 'ยกเลิก' })
    .click();

  await expect(dialog).not.toBeVisible();
});

// Test 2: ค่าเริ่มต้น + ทุกส่วนอยู่หน้าเดียว ไม่มีสเต็ป
test('Project form: ค่าเริ่มต้นถูกต้องและแสดงทุกส่วนในหน้าเดียว', async ({ page }) => {
  const dialog = await openAddModal(page);

  const nameInput = dialog.locator('input[placeholder*="ระบุชื่อโปรเจกต์"]').first();
  await expect(nameInput).toHaveValue('');
  // โปรเจกต์ใหม่ไม่มีตัวเลือกสถานะ (เริ่มที่วางแผนเสมอ)
  await expect(dialog.getByText('สถานะโปรเจกต์')).toHaveCount(0);
  await expect(dialog.locator('.stepper-prio-btn.prio-normal')).toHaveClass(/active/);
  // วันเริ่มเติมเป็นวันนี้ให้อัตโนมัติ
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  await expect(dialog.locator('input[type="date"]').first()).toHaveValue(today);

  await expect(dialog.getByText('ข้อมูลทั่วไป', { exact: true })).toBeVisible();
  await expect(dialog.getByText('ผู้รับผิดชอบและทีมงาน', { exact: true })).toBeVisible();
  await expect(dialog.getByText('สิ่งที่ส่งมอบและกำหนดเวลา', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'ถัดไป' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'แบบขั้นตอน' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'หน้าเดียว' })).toHaveCount(0);
  await expect(dialog.getByText('(Basic Information)')).toHaveCount(0);
});

// Test 3: กรอกชื่ออย่างเดียวก็สร้างได้ (เดิมต้องกดถัดไป 2 ครั้ง) + ชื่อว่างแจ้งเตือน
test('Project form: ชื่อว่างแจ้งเตือน และกรอกแค่ชื่อแล้วบันทึกได้ทันที', async ({ page }) => {
  const dialog = await openAddModal(page);
  await dialog.getByRole('button', { name: 'บันทึก' }).click();
  await expect(dialog.getByText('กรุณาระบุชื่อโปรเจกต์')).toBeVisible();

  const projectName = `Quick Project ${Date.now()}`;
  await dialog.locator('input[placeholder*="ระบุชื่อโปรเจกต์"]').first().fill(projectName);
  await dialog.getByRole('button', { name: 'บันทึก' }).click();
  await expect(dialog).not.toBeVisible();
  const card = page.locator('.project-card-item').filter({ hasText: projectName });
  await expect(card).toBeVisible();
  await expect(card.locator('.tracking-pill-status.status-planning')).toBeVisible();
  await expect(card.locator('.project-card-owner-name')).toHaveText('Kittipat Samran');
});

// Test 4: Project Owner selection stays synchronized with the Project Team.
test('Project form: Project Owner can be changed and stays in the Project Team', async ({ page }) => {
  const dialog = await openAddModal(page);
  await dialog.locator('input[placeholder*="ระบุชื่อโปรเจกต์"]').first().fill('โปรเจกต์ทดสอบ Owner Sync');

  const ownerSelect = dialog.getByLabel('เลือก Project Owner');
  await expect(ownerSelect).toBeVisible();
  await expect(ownerSelect).toHaveValue('emp-001');
  await expect(ownerSelect).toBeEnabled();
  const originalOwnerCheckbox = dialog.locator('#project-team-emp-001');
  await expect(originalOwnerCheckbox).toBeChecked();
  await expect(originalOwnerCheckbox).toBeDisabled();
  await dialog.locator('#project-team-emp-003').check();
  await expect(dialog.getByText(/สมาชิกที่เลือก:/)).toContainText('2 คน');

  await ownerSelect.selectOption('emp-002');
  await expect(dialog.locator('#project-team-emp-002')).toBeChecked();
  await expect(dialog.locator('#project-team-emp-002')).toBeDisabled();
  await expect(originalOwnerCheckbox).not.toBeChecked();
  await expect(originalOwnerCheckbox).toBeEnabled();
  await expect(dialog.locator('#project-team-emp-003')).toBeChecked();
  await expect(dialog.getByText(/สมาชิกที่เลือก:/)).toContainText('2 คน');

  await ownerSelect.selectOption('emp-001');
  await expect(originalOwnerCheckbox).toBeChecked();
  await expect(originalOwnerCheckbox).toBeDisabled();
  await expect(dialog.locator('#project-team-emp-002')).not.toBeChecked();
  await expect(dialog.locator('#project-team-emp-003')).toBeChecked();
  await expect(dialog.getByText(/สมาชิกที่เลือก:/)).toContainText('2 คน');
});

// Test 5: Deliverables เป็น optional, ตรวจวันที่ แล้วสร้างสำเร็จ
test('Project form: Deliverables เป็น Optional ตรวจสอบวันที่ และสร้างโปรเจกต์สำเร็จ', async ({ page }) => {
  const dialog = await openAddModal(page);
  const projectName = `Form PW Project ${Date.now()}`;
  await dialog.locator('input[placeholder*="ระบุชื่อโปรเจกต์"]').first().fill(projectName);

  const ownerSelect = dialog.getByLabel('เลือก Project Owner');
  await ownerSelect.selectOption('emp-002');
  await expect(dialog.locator('#project-team-emp-002')).toBeChecked();
  await expect(dialog.locator('#project-team-emp-002')).toBeDisabled();
  await expect(dialog.getByText(/สมาชิกที่เลือก:/)).toContainText('1 คน');

  const deliverablesToggle = dialog.locator('#stepper-deliverables-toggle');
  await expect(deliverablesToggle).toHaveAttribute('aria-pressed', 'false');
  // ช่องรายละเอียดสิ่งส่งมอบถูกตัดออก (บันทึกแล้วไม่แสดงที่ไหน) — เปิดสวิตช์แล้วไม่มี textarea โผล่
  await deliverablesToggle.click();
  await expect(dialog.locator('textarea[placeholder*="คู่มือการใช้งาน"]')).toHaveCount(0);
  await deliverablesToggle.click();

  const startDateInput = dialog.locator('input[type="date"]').first();
  const dueDateInput = dialog.locator('input[type="date"]').nth(1);
  await startDateInput.fill('2026-12-31');
  await dueDateInput.fill('2026-01-01');
  await dialog.getByRole('button', { name: 'บันทึก' }).click();
  await expect(dialog.getByText('วันที่เริ่มต้นต้องไม่มากกว่ากำหนดส่ง')).toBeVisible();

  await startDateInput.fill('2026-01-01');
  await dueDateInput.fill('2026-03-31');
  await dialog.getByRole('button', { name: 'บันทึก' }).click();
  await expect(dialog).not.toBeVisible();

  const projectCard = page.locator('.project-card-item').filter({ hasText: projectName });
  await expect(projectCard).toBeVisible();
  await expect(projectCard.locator('.tracking-pill-status.status-planning')).toBeVisible();
  await expect(projectCard.locator('.project-card-owner-name')).toHaveText('Napat Chaiyaphon');
});

// Test 6: ตั้ง Team Lead ในฟอร์มได้ (เลือกจากสมาชิก) — เอาคนนั้นออกจากทีมแล้ว Team Lead ถูกล้าง
test('Project form: Team Lead is chosen from team members and shown in the workspace', async ({ page }) => {
  const dialog = await openAddModal(page);
  const projectName = `Team Lead Project ${Date.now()}`;
  await dialog.locator('input[placeholder*="ระบุชื่อโปรเจกต์"]').first().fill(projectName);
  const leadSelect = dialog.locator('#project-team-lead');
  await expect(leadSelect.locator('option')).toHaveCount(2); // ยังไม่กำหนด + Owner
  await dialog.locator('#project-team-emp-009').check();
  await leadSelect.selectOption('emp-009');
  await dialog.locator('#project-team-emp-009').uncheck();
  await expect(leadSelect).toHaveValue('');
  await dialog.locator('#project-team-emp-009').check();
  await leadSelect.selectOption('emp-009');
  await dialog.getByRole('button', { name: 'บันทึก' }).click();
  await expect(dialog).not.toBeVisible();

  await page.locator('.project-card-item').filter({ hasText: projectName }).locator('.project-card-navigation-link').click();
  await expect(page.locator('.project-detail-header')).toContainText('Korn Tawonphon');
});

test('Dual-View: สลับระหว่างมุมมอง Table และ Card ค้นหา กรอง และเรียกใช้ Action ได้อย่างถูกต้อง', async ({ page }) => {
  // ปุ่มแก้ไข / ลบขึ้นเฉพาะคนที่มีสิทธิ์ (backend ก็ไม่ให้คนอื่นแก้) — ใช้ ADMIN emp-008
  await switchUser(page, 'emp-008');
  // ตรวจสอบค่าเริ่มต้นเป็น Card View
  const tableToggle = page.getByRole('button', { name: /มุมมองตาราง/ });
  const cardToggle = page.getByRole('button', { name: /มุมมองการ์ด/ });
  await expect(cardToggle).toHaveClass(/active/);
  await expect(tableToggle).not.toHaveClass(/active/);

  // Card View renders first.
  const trackingTable = page.locator('.tracking-table');
  await expect(trackingTable).not.toBeVisible();

  // Verify project cards are shown by default.
  const cards = page.locator('.project-card-item');
  const initialCardCount = await cards.count();
  expect(initialCardCount).toBeGreaterThan(0);

  // ทดสอบค้นหาใน Card View
  const searchInput = page.getByRole('searchbox', { name: 'ค้นหาโปรเจกต์' });
  await searchInput.fill('รายงานผลการฝึกงาน Mecha');
  await expect(cards).toHaveCount(1);
  await expect(cards.first().locator('.project-card-title')).toContainText('รายงานผลการฝึกงาน Mecha');

  // สลับกลับมายัง Table View — ตรวจสอบว่าเงื่อนไขค้นหายังคงอยู่
  await tableToggle.click();
  await expect(trackingTable).toBeVisible();
  await expect(page.locator('.tracking-project-name')).toContainText('รายงานผลการฝึกงาน Mecha');
  await expect(searchInput).toHaveValue('รายงานผลการฝึกงาน Mecha');

  // Status filtering stays applied in both views.
  await searchInput.fill('');
  const statusFilter = page.getByRole('combobox', { name: 'กรองตามสถานะ' });
  await statusFilter.selectOption('planning');
  await expect(page.locator('.tracking-table .tracking-pill-status.status-planning').first()).toBeVisible();

  await cardToggle.click();
  const planningCards = page.locator('.project-card-item');
  await expect(planningCards.first()).toBeVisible();
  await expect(planningCards.first().locator('.tracking-pill-status.status-planning')).toBeVisible();

  // ล้างตัวกรอง
  await page.getByRole('button', { name: /ล้างตัวกรอง/ }).click();
  await expect(searchInput).toHaveValue('');

  // ทดสอบเปิด Modal แก้ไขผ่านปุ่ม icon-only ที่มี accessible name.
  const card = page.locator('.project-card-item').first();
  const editBtn = card.getByRole('button', { name: /^แก้ไข / });
  await editBtn.click();
  await expect(page).toHaveURL(/\/PROJECT-MANAGEMENT\/projects$/);

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('แก้ไขโปรเจกต์')).toBeVisible();

  // ปิด modal
  await dialog.getByRole('button', { name: 'ยกเลิก' }).click();
  await expect(dialog).not.toBeVisible();

  // Delete action opens the existing confirmation flow.
  const deleteBtn = card.getByRole('button', { name: /^ลบ / });
  await deleteBtn.click();
  await expect(page).toHaveURL(/\/PROJECT-MANAGEMENT\/projects$/);
  const deleteDialog = page.getByRole('dialog');
  await expect(deleteDialog).toBeVisible();
  await expect(deleteDialog.getByText('ยืนยันการลบโปรเจกต์')).toBeVisible();
  await expect(deleteDialog.getByText(/คุณต้องการลบโปรเจกต์/)).toBeVisible();
  await deleteDialog.getByRole('button', { name: 'ยกเลิก' }).click();
  await expect(deleteDialog).not.toBeVisible();
});

test('Card View: แสดงข้อมูล Priority, Status, และ Milestone Progress สอดคล้องกับ Table View', async ({ page }) => {
  await switchUser(page, 'emp-008'); // ปุ่มแก้ไข / ลบขึ้นเฉพาะคนที่มีสิทธิ์
  // สลับไปยัง Card View
  const cardToggle = page.getByRole('button', { name: /มุมมองการ์ด/ });
  await cardToggle.click();

  const cards = page.locator('.project-card-item');
  await expect(cards.first()).toBeVisible();

  // ตรวจสอบว่าทุกการ์ดมีป้าย Priority และ Status ที่ตรงตามมาตรฐานของระบบ
  const firstCard = cards.first();
  await expect(firstCard.locator('.project-card-category')).toBeVisible();
  await expect(firstCard.locator('.tracking-pill-priority')).toBeVisible();
  await expect(firstCard.locator('.tracking-pill-status')).toBeVisible();
  await expect(firstCard.locator('.project-card-owner-sec')).toContainText('ผู้รับผิดชอบ');
  await expect(firstCard.locator('.project-card-owner-name')).not.toContainText('@');
  await expect(firstCard.locator('.project-card-team-sec')).toContainText(/ทีมงาน · \d+ คน/);
  await expect(firstCard.locator('.project-card-team-avatars .project-card-avatar').first()).toBeVisible();

  // ตรวจสอบส่วน Milestone Progress
  await expect(firstCard.locator('.project-card-progress-sec')).toBeVisible();

  // ค้นหาโปรเจกต์ที่ยังไม่มีงาน (เดิมคือโปรเจกต์ Trainee ซึ่งถูกแทนด้วยข้อมูลตัวอย่างใน mock data แล้ว)
  const searchInput = page.getByRole('searchbox', { name: 'ค้นหาโปรเจกต์' });
  await searchInput.fill('รายงานผลการฝึกงาน Mecha');
  await expect(cards).toHaveCount(1);

  // ตรวจสอบว่าโปรเจกต์เดิมยังแสดงสถานะและข้อมูลทีมจริง
  const traineeCard = cards.first();
  await expect(traineeCard.locator('.project-card-title')).toContainText('รายงานผลการฝึกงาน Mecha');
  await expect(traineeCard.locator('.project-card-category')).toContainText('เอกสารและการฝึกอบรม');
  await expect(traineeCard.locator('.project-card-owner-name')).toHaveText('Supachai Meesuk');
  await expect(traineeCard.locator('.project-card-team-sec')).toContainText('1 คน');
  await expect(traineeCard.locator('.tracking-progress-label')).toHaveText('ไม่มีข้อมูล Milestone');

  const footer = traineeCard.locator('.project-card-footer');
  await expect(footer.locator('.project-card-date-info')).toBeVisible();
  await expect(footer.locator('.project-card-action-btns')).toBeVisible();
  await expect(footer.getByRole('button', { name: 'แก้ไข รายงานผลการฝึกงาน Mecha' })).toBeVisible();
  await expect(footer.getByRole('button', { name: 'ลบ รายงานผลการฝึกงาน Mecha' })).toBeVisible();
  await expect(footer.locator('.project-card-date-text')).toContainText('วัน');

  // Seed Projects have no Tasks; the paused sample stays distinct from completed work.
  await searchInput.fill('เว็บไซต์องค์กร Mecha 2026');
  const pausedCard = cards.first();
  await expect(pausedCard.locator('.tracking-pill-status.status-on_hold')).toBeVisible();
  await expect(pausedCard.locator('.tracking-progress-label')).toHaveText('ไม่มีข้อมูล Milestone');
});

test('Project Workspace: เปิดจากหลายพื้นที่บนการ์ด รองรับ URL โดยตรง และแจ้งเมื่อไม่พบโปรเจกต์', async ({ page }) => {
  await page.getByRole('button', { name: /มุมมองการ์ด/ }).click();

  const cards = page.locator('.project-card-item');
  const firstCard = cards.first();
  const firstName = await firstCard.locator('.project-card-title').innerText();
  const firstLink = firstCard.locator('.project-card-navigation-link');
  const firstHref = await firstLink.getAttribute('href');
  const firstId = firstHref.split('/').pop();

  await firstLink.click({ position: { x: 12, y: 12 } });
  await expect(page).toHaveURL(new RegExp(`/projects/${firstId}$`));
  await expect(page.getByRole('heading', { level: 1, name: firstName })).toBeVisible();

  await page.goBack();
  await page.getByRole('button', { name: /มุมมองการ์ด/ }).click();
  await expect(cards.first()).toBeVisible();

  const secondCard = cards.nth(1);
  const secondLink = secondCard.locator('.project-card-navigation-link');
  const secondHref = await secondLink.getAttribute('href');
  const secondId = secondHref.split('/').pop();
  const secondBox = await secondLink.boundingBox();
  await secondLink.click({ position: { x: 12, y: secondBox.height - 16 } });
  await expect(page).toHaveURL(new RegExp(`/projects/${secondId}$`));

  await page.goto(`${PROJECT_URL}/${firstId}`);
  await expect(page.getByRole('heading', { level: 1, name: firstName })).toBeVisible();

  await page.goto(`${PROJECT_URL}/not-a-project`);
  await expect(page.getByRole('heading', { name: 'ไม่พบโปรเจกต์' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'กลับไปหน้าโปรเจกต์' })).toHaveAttribute('href', /\/projects$/);
});

test('Project Workspace: project icon paints above the gradient in its overlap area', async ({ page }) => {
  await openWorkspaceProject(page, 1);
  const overlapVisible = await page.locator('.project-detail-project-icon').evaluate((icon) => {
    const rect = icon.getBoundingClientRect();
    const samples = [
      [rect.x + rect.width / 2, rect.y + 8],
      [rect.x + rect.width / 2, rect.y + rect.height / 2],
      [rect.x + rect.width / 2, rect.y + rect.height - 8],
    ];
    return samples.every(([x, y]) => icon.contains(document.elementFromPoint(x, y)));
  });

  expect(overlapVisible).toBe(true);
});

test('Project Workspace: Overview ใช้เฉพาะ Tasks ของโปรเจกต์ที่เลือก', async ({ page }) => {
  const projectOneTask = `Overview Project 5 ${Date.now()}`;
  const otherProjectTask = `Overview Project 3 ${Date.now()}`;
  await createWorkspaceTask(page, { projectId: 5, title: projectOneTask, dueDate: '2026-10-01' });
  await createWorkspaceTask(page, { projectId: 3, title: otherProjectTask });
  await openWorkspaceProject(page, 5);

  await expect(page.getByRole('heading', { level: 1, name: 'เว็บไซต์องค์กร Mecha 2026' })).toBeVisible();
  await expect(page.getByText('ความคืบหน้ารวม')).toBeVisible();
  await expect(page.locator('.project-detail-kpi.status-summary')).toContainText('สรุปสถานะงาน');

  const taskList = page.getByRole('list', { name: 'งานในโปรเจกต์นี้' });
  await expect(taskList.getByText(projectOneTask)).toBeVisible();
  await expect(taskList.getByText(otherProjectTask)).toHaveCount(0);

  await page.getByRole('tab', { name: /^งาน/ }).click();
  await expect(page.locator('.project-tasks-row').getByText(projectOneTask)).toBeVisible();
  await expect(page.locator('.project-tasks-row').getByText(otherProjectTask)).toHaveCount(0);
  await page.getByRole('tab', { name: 'ภาพรวม', exact: true }).click();
  await expect(taskList.getByText(projectOneTask)).toBeVisible();
});

test('Project Workspace: เปิดโปรเจกต์จากชื่อใน Table View', async ({ page }) => {
  await page.getByRole('button', { name: /มุมมองตาราง/ }).click();
  const projectLink = page.locator('.tracking-project-link').first();
  const projectName = await projectLink.innerText();
  const projectId = (await projectLink.getAttribute('href')).split('/').pop();

  await projectLink.click();

  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));
  await expect(page.getByRole('heading', { level: 1, name: projectName })).toBeVisible();
});

test('Project Workspace: เปิดการ์ดด้วยแป้นพิมพ์ได้', async ({ page }) => {
  await page.getByRole('button', { name: /มุมมองการ์ด/ }).click();
  const projectLink = page.locator('.project-card-navigation-link').first();
  const projectName = await page.locator('.project-card-item').first().locator('.project-card-title').innerText();
  const projectId = (await projectLink.getAttribute('href')).split('/').pop();

  await projectLink.focus();
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));
  await expect(page.getByRole('heading', { level: 1, name: projectName })).toBeVisible();
});

test('Project Workspace: Overview ใช้งานได้บนหน้าจอมือถือโดยไม่มี horizontal overflow หรือ browser error', async ({ page }) => {
  const browserErrors = [];
  page.on('pageerror', (error) => browserErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') browserErrors.push(message.text());
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await openWorkspaceProject(page, 5);

  await expect(page.getByRole('heading', { level: 1, name: 'เว็บไซต์องค์กร Mecha 2026' })).toBeVisible();
  await expect(page.getByRole('tablist', { name: 'เมนูโปรเจกต์' })).toBeVisible();
  const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(pageWidth).toBeLessThanOrEqual(390);
  expect(browserErrors).toEqual([]);
});

test('Project Workspace: ใช้ข้อมูลจริงใน Header และเปิด Project Edit modal เดิม', async ({ page }) => {
  await switchUser(page, 'emp-008'); // เจ้าของโปรเจกต์ 5 — ปุ่มแก้ไขขึ้นเฉพาะคนที่มีสิทธิ์
  await openWorkspaceProject(page, 5);

  const header = page.locator('.project-detail-header');
  await expect(header.getByRole('heading', { level: 1, name: 'เว็บไซต์องค์กร Mecha 2026' })).toBeVisible();
  await expect(header.getByText('พักไว้')).toBeVisible();
  await expect(header.getByText('ระบบองค์กร')).toBeVisible();
  await expect(header.locator('.project-detail-person-label').filter({ hasText: /^Project Owner$/ })).toBeVisible();
  await expect(header.getByText('Supachai Meesuk')).toBeVisible();
  await expect(header.getByRole('img', { name: /^ความคืบหน้า \d+%$/ })).toBeVisible();
  await expect(header.locator('.project-detail-person-label').filter({ hasText: /^Team Lead$/ })).toHaveCount(0);

  await header.getByRole('button', { name: 'แก้ไขโปรเจกต์' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('แก้ไขโปรเจกต์')).toBeVisible();
});

test('Project status: วางแผน → กำลังทำ เองเมื่อมีงานเริ่ม และฟอร์มเลือกได้แค่ อัตโนมัติ / พักไว้ / ยกเลิก', async ({ page }) => {
  const title = `Auto status ${Date.now()}`;
  // โปรเจกต์ 3 = วางแผน ไม่มีงาน · สร้างงานไว้เฉย ๆ ยังเป็นวางแผน
  await createWorkspaceTask(page, { projectId: 3, title, dueDate: '2026-11-20' });
  const header = page.locator('.project-detail-header');
  await expect(header.getByText('วางแผน', { exact: true })).toBeVisible();

  await page.locator('.project-tasks-row').filter({ hasText: title }).click();
  const detail = getWorkspaceTaskDetail(page);
  await detail.getByRole('button', { name: 'เริ่มงาน' }).click();
  await detail.getByRole('button', { name: 'ปิดรายละเอียดงาน' }).click();
  await expect(header.getByText('กำลังทำ', { exact: true })).toBeVisible();

  await header.getByRole('button', { name: 'แก้ไขโปรเจกต์' }).click();
  const dialog = page.getByRole('dialog');
  const statusSelect = dialog.locator('select.stepper-fld').filter({ has: page.locator('option[value="auto"]') });
  await expect(statusSelect).toHaveValue('auto');
  await expect(statusSelect.locator('option')).toHaveText(['อัตโนมัติ (ตอนนี้: กำลังทำ)', 'พักไว้', 'ยกเลิก']);

  // พักไว้ = ระบบไม่แตะ · กลับเป็นอัตโนมัติ = คำนวณจากงานทันที
  await statusSelect.selectOption('on_hold');
  await dialog.getByRole('button', { name: /บันทึก/ }).last().click();
  await expect(header.getByText('พักไว้', { exact: true })).toBeVisible();
  await header.getByRole('button', { name: 'แก้ไขโปรเจกต์' }).click();
  await page.getByRole('dialog').locator('select.stepper-fld').filter({ has: page.locator('option[value="auto"]') }).selectOption('auto');
  await page.getByRole('dialog').getByRole('button', { name: /บันทึก/ }).last().click();
  await expect(header.getByText('กำลังทำ', { exact: true })).toBeVisible();
});

test('Project Workspace: งานจาก Attention เปิดรายละเอียดงานแบบ Inline', async ({ page }) => {
  const overdueDate = new Date();
  overdueDate.setDate(overdueDate.getDate() - 7);
  await createWorkspaceTask(page, {
    title: `Overdue Workspace Task ${Date.now()}`,
    dueDate: overdueDate.toISOString().slice(0, 10),
  });
  await openWorkspaceProject(page, 1);
  await page.getByRole('tab', { name: 'ภาพรวม', exact: true }).click();
  const attentionItem = page.locator('.project-detail-attention-row').first();
  const taskTitle = await attentionItem.locator('.project-detail-attention-copy strong').innerText();

  await attentionItem.click();

  await expect(page).toHaveURL(/\/projects\/1$/);
  const detail = getWorkspaceTaskDetail(page);
  await expect(detail).toBeVisible();
  await expect(detail.getByRole('heading', { name: taskTitle })).toBeVisible();
  await expect(page.getByRole('tab', { name: /^งาน/ })).toHaveAttribute('aria-selected', 'true');
});

test('Project Workspace: Tasks tab filters project tasks and opens task details', async ({ page }) => {
  const projectOneTask = `Project 5 urgent task ${Date.now()}`;
  const projectOneHighPriorityTask = `Project 5 high task ${Date.now()}`;
  const projectTwoTask = `Project 3 task ${Date.now()}`;
  await createWorkspaceTask(page, { projectId: 5, title: projectOneTask, priority: 'urgent' });
  await createWorkspaceTask(page, { projectId: 5, title: projectOneHighPriorityTask, priority: 'high' });
  await createWorkspaceTask(page, { projectId: 3, title: projectTwoTask });

  await openWorkspaceProject(page, 5);
  await page.getByRole('tab', { name: /^งาน/ }).click();

  const taskRows = page.locator('.project-tasks-row');
  await expect(page.getByRole('group', { name: 'กรองงานตามสถานะ' })).toBeVisible();
  await expect(taskRows).toHaveCount(2);
  await expect(taskRows.getByText(projectOneTask)).toBeVisible();
  await expect(taskRows.getByText(projectTwoTask)).toHaveCount(0);

  await page.locator('.project-tasks-status-filter[data-status="not_started"]').click();
  await expect(taskRows).toHaveCount(2);

  await page.locator('.project-tasks-status-filter[data-status="all"]').click();
  await taskRows.filter({ hasText: projectOneTask }).click();
  const detail = getWorkspaceTaskDetail(page);
  await expect(detail).toBeVisible();
  await expect(detail.getByRole('heading', { name: projectOneTask })).toBeVisible();
  await detail.getByRole('button', { name: 'ปิดรายละเอียดงาน' }).click();

  await expect(page).toHaveURL(/\/projects\/5$/);
  await expect(page.getByRole('tab', { name: /^งาน/ })).toHaveAttribute('aria-selected', 'true');
  await expect(taskRows.filter({ hasText: projectOneTask })).toBeVisible();

  await page.getByRole('link', { name: /โปรเจกต์/ }).first().click();
  await page.locator('.project-card-item').filter({ hasText: 'รายงานผลการฝึกงาน Mecha' }).locator('.project-card-navigation-link').click();
  await page.getByRole('tab', { name: /^งาน/ }).click();
  await expect(page.locator('.project-tasks-row').getByText(projectTwoTask)).toBeVisible();
  await expect(page.locator('.project-tasks-row').getByText(projectOneTask)).toHaveCount(0);
});

test('Project Workspace: Tasks tab shows an empty state for a project without tasks', async ({ page }) => {
  await openWorkspaceProject(page, 3);
  await page.getByRole('tab', { name: /^งาน/ }).click();
  await expect(page.locator('.project-tasks-empty')).toHaveText('ไม่มีงานในสถานะนี้');
  await expect(page.locator('.workspace-task-detail')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('tab', { name: /^บอร์ด/ }).click();
  await expect(page.locator('.project-board-column')).toHaveCount(4);
  await expect(page.locator('.project-board-column-empty')).toHaveCount(4);

  await switchUser(page, 'emp-008');
  await page.getByRole('tab', { name: /^ทีม/ }).click();
  await expect(page.locator('.workspace-member-row')).toHaveCount(1);
  await expect(page.locator('.workspace-member-role.is-owner')).toHaveText('Owner');

  await page.getByRole('tab', { name: /^สิ่งที่ส่งมอบ/ }).click();
  await expect(page.locator('.workspace-reference-empty-note')).toHaveText('ยังไม่มีสิ่งที่ต้องส่งมอบ');

  await page.getByRole('tab', { name: /^ประวัติ/ }).click();
  await expect(page.locator('.workspace-reference-empty-note')).toHaveCount(0);

  await page.getByRole('tab', { name: /^ภาพรวม/ }).click();
  const closure = page.locator('.workspace-closure');
  await expect(closure.getByRole('button', { name: 'ส่งขออนุมัติปิดโปรเจกต์' })).toBeDisabled();
  await expect(closure.locator('.project-detail-closure-copy').first()).toContainText('งาน 0/0');
});

test('Project Workspace: Task form shows one modal body and limits reviewers to Project Team members', async ({ page }) => {
  await addWorkspaceMember(page, 1, 'emp-002');
  await addWorkspaceMember(page, 1, 'emp-009');
  await switchUser(page, 'emp-008');
  const tasksTab = page.getByRole('tab', { name: /^งาน/ });
  await tasksTab.click();
  await expect(tasksTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.project-tasks-panel')).toBeVisible();
  await page.getByRole('button', { name: 'เพิ่มงาน', exact: true }).click();

  const dialog = page.getByRole('dialog').last();
  await expect(dialog.locator('.modal-body')).toHaveCount(1);
  await dialog.locator('#workspace-task-assignee').selectOption('emp-008');
  const reviewerIds = await dialog.locator('#workspace-task-reviewer option').evaluateAll((options) => (
    options.map((option) => option.value).filter(Boolean)
  ));
  // ตัวเลือกแรกคือ "ตรวจเอง" (ค่า = ผู้รับผิดชอบ) ตามด้วยสมาชิกคนอื่นในทีม
  expect(reviewerIds).toEqual(['emp-008', 'emp-002', 'emp-009']);

  await dialog.locator('.workspace-checklist-template-actions').getByRole('button', { name: '+ พัฒนา' }).click();
  const checklistRows = dialog.locator('.workspace-checklist-builder-row');
  await expect(checklistRows).toHaveCount(4);
  const checklistTitles = await checklistRows.locator('.workspace-task-checklist-item-title').allTextContents();
  const firstChecklistTitle = checklistTitles[0];
  const secondChecklistTitle = checklistTitles[1];
  const firstChecklistRow = checklistRows.first();
  const firstMoveUp = firstChecklistRow.getByRole('button', { name: `เลื่อน ${firstChecklistTitle} ขึ้น` });
  const firstMoveDown = firstChecklistRow.getByRole('button', { name: `เลื่อน ${firstChecklistTitle} ลง` });
  const lastMoveDown = checklistRows.last().getByRole('button', { name: `เลื่อน ${checklistTitles[3]} ลง` });
  await expect(firstMoveUp).toBeDisabled();
  await expect(firstMoveDown).toBeEnabled();
  await expect(lastMoveDown).toBeDisabled();

  const controlStyles = await firstChecklistRow.locator('button[aria-label]').evaluateAll((buttons) => (
    buttons.map((button) => {
      const style = getComputedStyle(button);
      return {
        background: style.backgroundColor,
        borderWidth: style.borderTopWidth,
        borderRadius: style.borderRadius,
        boxShadow: style.boxShadow,
        width: style.width,
        height: style.height,
        color: style.color,
      };
    })
  ));
  expect(controlStyles).toHaveLength(3);
  for (const style of controlStyles) {
    expect(style).toMatchObject({
      background: 'rgba(0, 0, 0, 0)',
      borderWidth: '0px',
      borderRadius: '0px',
      boxShadow: 'none',
      width: '32px',
      height: '44px',
    });
  }
  expect(controlStyles[2].color).toBe('rgb(185, 28, 28)');

  await firstMoveDown.click();
  await expect(checklistRows.nth(0).locator('.workspace-task-checklist-item-title')).toHaveText(secondChecklistTitle);
  await expect(checklistRows.nth(1).locator('.workspace-task-checklist-item-title')).toHaveText(firstChecklistTitle);
  await checklistRows.first().getByRole('button', { name: `ลบ ${secondChecklistTitle}` }).click();
  await expect(checklistRows).toHaveCount(3);
  await expect(checklistRows.first().locator('.workspace-task-checklist-item-title')).toHaveText(firstChecklistTitle);

  await dialog.locator('#workspace-task-title').fill('Eligible reviewer validation');
  await dialog.locator('#workspace-task-due').fill('2026-12-20');
  await dialog.locator('#workspace-task-reviewer').evaluate((select) => select.add(new Option('Outside Project Team', 'emp-020')));
  await dialog.locator('#workspace-task-reviewer').selectOption('emp-020');
  await dialog.getByRole('button', { name: 'สร้างงาน' }).click();
  await expect(dialog.getByRole('alert')).toContainText('กรุณากำหนดผู้ตรวจงานจากสมาชิกโปรเจกต์');
  await expect(page.locator('.project-tasks-row').filter({ hasText: 'Eligible reviewer validation' })).toHaveCount(0);
  await dialog.locator('#workspace-task-reviewer').selectOption('emp-009');
  await dialog.getByRole('button', { name: 'สร้างงาน' }).click();
  await expect(page.locator('.project-tasks-row').filter({ hasText: 'Eligible reviewer validation' })).toBeVisible();
});

test('Project Workspace: Tasks tab fits mobile screens without browser errors', async ({ page }) => {
  const browserErrors = [];
  page.on('pageerror', (error) => browserErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') browserErrors.push(message.text());
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${PROJECT_URL}/1`);
  await page.getByRole('tab', { name: /^งาน/ }).click();
  await expect(page.locator('.project-tasks-panel')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: 'เพิ่มงาน', exact: true }).click();
  const taskDialog = page.getByRole('dialog').last();
  await expect(taskDialog).toBeVisible();
  await expect(taskDialog.locator('.workspace-task-modal-columns')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(browserErrors).toEqual([]);
});

test('Workload: แสดงสมาชิกทุกคน สลับดูตามทีม และกรองทีมได้', async ({ page }) => {
  await page.goto('/PROJECT-MANAGEMENT/workload');
  await expect(page.getByRole('heading', { name: /ภาระงานของทีม/ })).toBeVisible();
  // USER (emp-001) เห็นเฉพาะตัวเอง + คนในโปรเจกต์ที่ตัวเองเห็น — ไม่ใช่ทั้งบริษัท
  await expect(page.locator('.workload-member')).toHaveCount(4);
  // ADMIN เห็นทุกคน
  await switchUser(page, 'emp-008');
  await expect(page.locator('.workload-member')).toHaveCount(20);
  await expect(page.locator('.workload-kpi[data-kpi="สมาชิก"]')).toContainText('20');
  // ไม่มีส่วนที่อิงชั่วโมงแล้ว
  await expect(page.getByText('Planned Workload')).toHaveCount(0);

  const expectedTeams = [
    { name: 'IT', members: ['Kittipat Samran', 'Napat Chaiyaphon', 'Sarin Numnonda', 'Supachai Meesuk', 'Korn Tawonphon', 'Nattapong Vejjakiva', 'Thitikan Bunserm'] },
    { name: 'AI', members: ['Thanakorn Wiset', 'Jirayu Phuangmalai', 'Prapat Suriyawong', 'Ekkachai Rompho', 'Goragod Wannasiri', 'Sarawut Phutthinat', 'New AI Engineer'] },
    // Thitikan อยู่ 2 ทีม (IT + Electrical) — คนหนึ่งอยู่ได้หลายทีม
    { name: 'Electrical', members: ['Wichai Prasertkul', 'Bodin Kittikorn', 'Veerapat Chokchai', 'Rattanakorn Phusit', 'Phumin Jareonsuk', 'New Electrical Trainee', 'Thitikan Bunserm'] },
  ];
  await page.getByRole('button', { name: 'ตามทีม' }).click();
  const teamCards = page.locator('.workload-team-card');
  await expect(teamCards).toHaveCount(expectedTeams.length);
  for (const [index, expectedTeam] of expectedTeams.entries()) {
    const teamCard = teamCards.nth(index);
    await expect(teamCard.locator('.workload-team-card-name')).toHaveText(expectedTeam.name);
    await expect(teamCard.locator('.workload-team-card-emp')).toHaveText(`${expectedTeam.members.length} คน`);
    const names = await teamCard.locator('.workload-team-member > span:first-child').allTextContents();
    expect([...names].sort()).toEqual([...expectedTeam.members].sort());
  }

  await page.getByLabel('กรองทีม').selectOption({ label: 'IT' });
  await page.getByRole('button', { name: 'รายคน' }).click();
  await expect(page.locator('.workload-member')).toHaveCount(7);
  await page.getByLabel('ค้นหาสมาชิก').fill('Kittipat');
  await expect(page.locator('.workload-member')).toHaveCount(1);
});

test('Project Workspace: task selection opens inline detail from every tab and preserves the Work Page return state', async ({ page }) => {
  const taskTitle = `Board task ${Date.now()}`;
  const otherTaskTitle = `Task switch ${Date.now()}`;
  const reviewTaskTitle = `Review state ${Date.now()}`;
  await createWorkspaceTask(page, { projectId: 5, title: taskTitle, dueDate: '2026-11-10' });
  await createWorkspaceTask(page, { projectId: 5, title: otherTaskTitle });
  await createWorkspaceTask(page, { projectId: 5, title: reviewTaskTitle });

  await openWorkspaceProject(page, 5);
  await page.getByRole('tab', { name: /^งาน/ }).click();
  const createdReviewTaskRow = page.locator('.project-tasks-row').filter({ hasText: reviewTaskTitle });
  await createdReviewTaskRow.click();
  let reviewTaskDetail = getWorkspaceTaskDetail(page);
  await reviewTaskDetail.getByRole('button', { name: 'เริ่มงาน' }).click();
  await reviewTaskDetail.getByRole('button', { name: 'ส่งตรวจ' }).click();
  await reviewTaskDetail.getByRole('button', { name: 'ปิดรายละเอียดงาน' }).click();

  const overviewTab = page.getByRole('tab', { name: 'ภาพรวม', exact: true });
  const tasksTab = page.getByRole('tab', { name: /^งาน/ });
  const boardTab = page.getByRole('tab', { name: /^บอร์ด/ });
  await overviewTab.click();
  const overviewTask = page.locator('.project-detail-task-row').first();
  const overviewTitle = (await overviewTask.locator('strong').innerText()).trim();
  await overviewTask.click();
  await expect(tasksTab).toHaveAttribute('aria-selected', 'true');
  await expect(getWorkspaceTaskDetail(page).getByRole('heading', { name: overviewTitle })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await getWorkspaceTaskDetail(page).getByRole('button', { name: 'ปิดรายละเอียดงาน' }).click();

  await tasksTab.click();
  await expect(page.locator('.project-tasks-panel')).toBeVisible();
  const selectedTaskRow = page.locator('.project-tasks-row').filter({ hasText: taskTitle });
  await selectedTaskRow.click();
  let taskDetail = getWorkspaceTaskDetail(page);
  await expect(taskDetail.getByRole('heading', { name: taskTitle })).toBeVisible();
  await expect(selectedTaskRow).toHaveClass(/selected/);
  const checklistTitle = `Temporary checklist ${Date.now()}`;
  await taskDetail.getByLabel('เพิ่มรายการ Checklist').fill(checklistTitle);
  await taskDetail.getByRole('button', { name: 'เพิ่ม Checklist' }).click();
  const editableItem = taskDetail.locator('.workspace-checklist li').filter({ hasText: checklistTitle });
  await editableItem.getByRole('button', { name: 'แก้ไข' }).click();
  await expect(taskDetail.locator('.workspace-checklist-edit')).toBeVisible();
  const otherTaskRow = page.locator('.project-tasks-row').filter({ hasText: otherTaskTitle });
  const otherTaskAriaLabel = await otherTaskRow.getAttribute('aria-label');
  await otherTaskRow.click();
  taskDetail = getWorkspaceTaskDetail(page);
  await expect(taskDetail.getByRole('heading', { name: otherTaskAriaLabel })).toBeVisible();
  await expect(page.locator('.workspace-task-action-panel')).toHaveCount(0);
  await expect(taskDetail.locator('.workspace-checklist-edit')).toHaveCount(0);
  await selectedTaskRow.click();
  taskDetail = getWorkspaceTaskDetail(page);
  await expect(taskDetail.getByRole('heading', { name: taskTitle })).toBeVisible();
  await expect(taskDetail.locator('.workspace-checklist-edit')).toHaveCount(0);
  const bodyOverflow = await page.locator('body').evaluate((element) => element.style.overflow);
  const workPage = page.locator('.workspace-task-detail');
  await expect(workPage).toBeVisible();
  for (const heading of ['เช็กลิสต์', 'ความคิดเห็น', 'ระยะเวลาแต่ละสถานะ', 'ประวัติของงานนี้']) {
    await expect(workPage.getByRole('heading', { name: new RegExp(heading) })).toBeVisible();
  }
  const commentText = `Work page comment ${Date.now()}`;
  await workPage.getByLabel('เขียนความคิดเห็น').fill(commentText);
  await workPage.getByRole('button', { name: 'ส่งความคิดเห็น' }).click();
  await expect(workPage.locator('.workspace-task-comments')).toContainText(commentText);
  // ไม่มีช่องกรอกชั่วโมงแล้ว — ระยะเวลาแต่ละสถานะระบบจับเอง (งานนี้ยังไม่เริ่ม = อยู่ที่ "ยังไม่เริ่ม")
  await expect(workPage.locator('.workspace-task-durations .is-current')).toContainText('ยังไม่เริ่ม');
  await expect(workPage.getByLabel('ชั่วโมง', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.locator('body').evaluate((element) => element.style.overflow)).toBe(bodyOverflow);
  taskDetail = getWorkspaceTaskDetail(page);
  await expect(taskDetail.getByRole('heading', { name: taskTitle })).toBeVisible();
  await expect(selectedTaskRow).toHaveClass(/selected/);

  await taskDetail.getByRole('button', { name: 'ลบงาน' }).click();
  await expect(page.locator('.workspace-task-action-panel')).toBeVisible();
  const actionSwitchTaskRow = page.locator('.project-tasks-row').filter({ hasText: otherTaskTitle });
  const actionSwitchTaskAriaLabel = await actionSwitchTaskRow.getAttribute('aria-label');
  await actionSwitchTaskRow.click();
  taskDetail = getWorkspaceTaskDetail(page);
  await expect(taskDetail.getByRole('heading', { name: actionSwitchTaskAriaLabel })).toBeVisible();
  await expect(page.locator('.workspace-task-action-panel')).toHaveCount(0);
  await selectedTaskRow.click();
  taskDetail = getWorkspaceTaskDetail(page);
  await expect(taskDetail.getByRole('heading', { name: taskTitle })).toBeVisible();
  await expect(page.locator('.workspace-task-comments')).toContainText(commentText);

  const pendingReviewTaskRow = page.locator('.project-tasks-row.status-pending_review').filter({ hasText: reviewTaskTitle });
  await pendingReviewTaskRow.click();
  taskDetail = getWorkspaceTaskDetail(page);
  await taskDetail.getByRole('button', { name: 'ถอนจากการตรวจ' }).click();
  await page.locator('#workspace-task-action-reason').fill('Temporary reason state');
  const reasonSwitchTaskRow = page.locator('.project-tasks-row').filter({ hasText: taskTitle });
  await reasonSwitchTaskRow.click();
  await expect(page.locator('.workspace-task-action-panel')).toHaveCount(0);
  await expect(page.locator('#workspace-task-action-reason')).toHaveCount(0);

  await boardTab.click();

  await expect(page.locator('.project-board-reference-note')).toContainText('ลากการ์ดไปวางในคอลัมน์ใหม่เพื่อเปลี่ยนสถานะ');
  const columns = page.locator('.project-board-column');
  await expect(columns).toHaveCount(4);

  const todo = page.locator('.project-board-column[data-status="not_started"]');
  const inProgress = page.locator('.project-board-column[data-status="in_progress"]');
  const review = page.locator('.project-board-column[data-status="pending_review"]');
  const done = page.locator('.project-board-column[data-status="completed"]');
  await expect(todo.getByText('ยังไม่เริ่ม', { exact: true })).toBeVisible();
  await expect(todo.locator('.project-board-count')).toHaveText('2');
  await expect(inProgress.locator('.project-board-count')).toHaveText('0');
  await expect(review.locator('.project-board-count')).toHaveText('1');
  await expect(done.locator('.project-board-count')).toHaveText('0');
  await expect(todo.getByText(taskTitle)).toBeVisible();

  await todo.getByRole('button', { name: `เปิดรายละเอียดงาน ${taskTitle}` }).click();
  await expect(tasksTab).toHaveAttribute('aria-selected', 'true');
  taskDetail = getWorkspaceTaskDetail(page);
  await expect(taskDetail.getByRole('heading', { name: taskTitle })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await taskDetail.getByRole('button', { name: 'ปิดรายละเอียดงาน' }).click();
  await expect(page).toHaveURL(/\/projects\/5$/);

  await overviewTab.click();
  await tasksTab.click();
  await boardTab.click();
  await expect(todo.getByText(taskTitle)).toBeVisible();

  await page.getByRole('tab', { name: /^ไทม์ไลน์/ }).click();
  await page.locator('.workspace-reference-timeline-row').filter({ hasText: taskTitle }).getByRole('button', { name: taskTitle }).click();
  await expect(tasksTab).toHaveAttribute('aria-selected', 'true');
  await expect(getWorkspaceTaskDetail(page).getByRole('heading', { name: taskTitle })).toBeVisible();
  await getWorkspaceTaskDetail(page).getByRole('button', { name: 'ปิดรายละเอียดงาน' }).click();

  await page.getByRole('link', { name: /โปรเจกต์/ }).first().click();
  await page.locator('.project-card-item').filter({ hasText: 'รายงานผลการฝึกงาน Mecha' }).locator('.project-card-navigation-link').click();
  await page.getByRole('tab', { name: /^บอร์ด/ }).click();
  const secondProjectTasks = page.locator('.project-board-task');
  await expect(page.locator('.project-board-column')).toHaveCount(4);
  await expect(page.locator('.project-board-column-empty')).toHaveCount(4);
  await expect(secondProjectTasks).toHaveCount(0);
});

test('Project Workspace: inline detail matches reference dimensions and wraps at target viewport widths', async ({ page }) => {
  for (const width of [1360, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/PROJECT-MANAGEMENT/projects/1');
    await page.getByRole('tab', { name: /^งาน/ }).click();
    await createWorkspaceTask(page, { projectId: 1, title: `Viewport task ${width} ${Date.now()}` });
    await page.locator('.project-tasks-row').first().click();

    const detail = getWorkspaceTaskDetail(page);
    await expect(detail).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const measurements = await page.evaluate(() => {
      const detailNode = document.querySelector('.workspace-task-detail');
      const listNode = document.querySelector('.project-tasks-main');
      const layoutNode = document.querySelector('.project-tasks-content');
      const style = getComputedStyle(detailNode);
      const rect = detailNode.getBoundingClientRect();
      const listRect = listNode.getBoundingClientRect();
      const cssRules = Array.from(document.styleSheets).flatMap((sheet) => {
        try { return Array.from(sheet.cssRules); } catch (_) { return []; }
      });
      const detailRule = cssRules.find((rule) => rule.selectorText === '.project-detail .workspace-task-detail');
      return {
        flexBasis: style.flexBasis,
        minWidth: style.minWidth,
        boxWidth: rect.width,
        padding: style.padding,
        declaredBorder: detailRule?.style.border || '',
        borderTopWidth: style.borderTopWidth,
        borderTopColor: style.borderTopColor,
        borderRadius: style.borderRadius,
        backgroundColor: style.backgroundColor,
        boxShadow: style.boxShadow,
        display: getComputedStyle(layoutNode).display,
        flexWrap: getComputedStyle(layoutNode).flexWrap,
        gap: getComputedStyle(layoutNode).gap,
        detailX: rect.x,
        detailY: rect.y,
        listX: listRect.x,
        listY: listRect.y,
        listBottom: listRect.bottom,
      };
    });
    expect(measurements.flexBasis).toBe('430px');
    expect(measurements.minWidth).toBe('300px');
    expect(measurements.boxWidth).toBe(width === 390 ? 346 : 476);
    expect(measurements.padding).toBe('22px');
    expect(measurements.declaredBorder).toMatch(/^1\.5px solid/);
    expect(measurements.borderTopWidth).toBe('1px');
    expect(measurements.borderTopColor).toBe('rgb(226, 232, 240)'); // --line (สีตามธีม)
    expect(measurements.borderRadius).toBe('20px');
    expect(measurements.backgroundColor).toBe('rgb(255, 255, 255)');
    expect(measurements.boxShadow).toContain('rgba(11, 31, 58, 0.05) 0px 1px 3px'); // --shadow-card (ตามธีม)
    expect(measurements.display).toBe('flex');
    expect(measurements.flexWrap).toBe('wrap');
    expect(measurements.gap).toBe('16px');
    if (width === 1360) {
      expect(Math.abs(measurements.detailY - measurements.listY)).toBeLessThanOrEqual(1);
      expect(measurements.detailX).toBeGreaterThan(measurements.listX);
    } else {
      expect(measurements.detailY).toBeGreaterThanOrEqual(measurements.listBottom);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: `/tmp/mecha-task-detail-${width}.png`, fullPage: true });

    const workPage = page.locator('.workspace-task-detail');
    await expect(workPage).toBeVisible();
    await expect(workPage.getByRole('heading', { name: /เช็กลิสต์/ })).toBeVisible();
    await expect(workPage.getByRole('heading', { name: /ความคิดเห็น/ })).toBeVisible();
    await expect(workPage.getByRole('heading', { name: 'ระยะเวลาแต่ละสถานะ' })).toBeVisible();
    await expect(workPage.getByRole('heading', { name: 'ประวัติของงานนี้' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    
  }
});

test('Tasks page: shows my tasks first and opens a task inside its Project Workspace (UX-10)', async ({ page }) => {
  const title = `General Task ${Date.now()}`;
  // createWorkspaceTask ใช้ผู้ใช้จำลอง emp-008 เป็นผู้รับผิดชอบ → อยู่ใน "งานของฉัน" ของ emp-008
  await createWorkspaceTask(page, { projectId: 1, title });
  await page.locator('.project-detail-breadcrumb a').click();
  await page.getByRole('link', { name: 'ตารางงาน', exact: true }).first().click();

  await expect(page.getByRole('button', { name: 'งานของฉัน' })).toHaveAttribute('aria-pressed', 'true');
  const taskRow = page.locator('.task-table tbody tr').filter({ hasText: title });
  await expect(taskRow).toBeVisible();
  // งานของคนอื่น (emp-002 รับผิดชอบ) ไม่อยู่ใน "งานของฉัน"
  await expect(page.locator('.task-table tbody tr').filter({ hasText: 'พัฒนาระบบแจ้งเตือนเครื่องหยุด' })).toHaveCount(0);
  await page.getByRole('button', { name: 'ทั้งหมด', exact: true }).click();
  await expect(page.locator('.task-table tbody tr').filter({ hasText: 'พัฒนาระบบแจ้งเตือนเครื่องหยุด' })).toBeVisible();

  await taskRow.locator('button[title="เปิดงานในโปรเจกต์"]').click();
  await expect(page).toHaveURL(/\/projects\/1$/);
  const detail = page.locator('.workspace-task-detail');
  await expect(detail).toBeVisible();
  await expect(detail.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('Home: "งานของฉัน" lists my tasks and opens one in its workspace (UX-11)', async ({ page }) => {
  const title = `Home My Task ${Date.now()}`;
  await createWorkspaceTask(page, { projectId: 1, title });
  await page.locator('.project-detail-breadcrumb a').click();
  await page.getByRole('link', { name: 'หน้าหลัก', exact: true }).first().click();

  const myWork = page.getByLabel('งานของฉัน', { exact: true });
  await expect(myWork).toBeVisible();
  const assigned = myWork.locator('section[aria-labelledby="my-work-assigned"]');
  const item = assigned.getByRole('button', { name: new RegExp(title) });
  await expect(item).toBeVisible();
  await item.click();
  await expect(page).toHaveURL(/\/projects\/1$/);
  await expect(page.locator('.workspace-task-detail').getByRole('heading', { name: title })).toBeVisible();
});

test('Project Workspace: Board empty state and mobile layout are usable', async ({ page }) => {
  const browserErrors = [];
  page.on('pageerror', (error) => browserErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') browserErrors.push(message.text());
  });

  const projectName = `Empty Board Project ${Date.now()}`;
  const dialog = await openAddModal(page);
  await dialog.locator('input[placeholder*="ระบุชื่อโปรเจกต์"]').first().fill(projectName);
  await expect(dialog.getByLabel('เลือก Project Owner')).toBeEnabled();
  await dialog.getByRole('button', { name: 'บันทึก' }).click();
  await expect(dialog).not.toBeVisible();

  await page.locator('.project-card-item').filter({ hasText: projectName }).locator('.project-card-navigation-link').click();
  await page.getByRole('tab', { name: /^บอร์ด/ }).click();
  await expect(page.locator('.project-board-column')).toHaveCount(4);
  await expect(page.locator('.project-board-column-empty')).toHaveCount(4);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${PROJECT_URL}/3`);
  await page.getByRole('tab', { name: /^บอร์ด/ }).click();
  await expect(page.locator('.project-board-column')).toHaveCount(4);
  await expect(page.locator('.project-board-column-empty')).toHaveCount(4);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(browserErrors).toEqual([]);
});

test('Project Workspace: all seven sections remain usable on mobile without page overflow', async ({ page }) => {
  const browserErrors = [];
  page.on('pageerror', (error) => browserErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') browserErrors.push(message.text());
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${PROJECT_URL}/1`);
  const tabs = [
    /^ภาพรวม/, /^งาน/, /^บอร์ด/, /^ทีม/, /^สิ่งที่ส่งมอบ/, /^ไทม์ไลน์/, /^ประวัติ/,
  ];

  for (const name of tabs) {
    const tab = page.getByRole('tab', { name });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  }

  const tabList = page.getByRole('tablist');
  const firstTab = tabList.getByRole('tab').first();
  const lastTab = tabList.getByRole('tab').last();
  expect(await tabList.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  await expect(tabList.getByRole('tab', { selected: true })).toHaveCount(1);

  await lastTab.press('ArrowRight');
  await expect(firstTab).toBeFocused();
  await expect(firstTab).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => tabList.evaluate((element) => element.scrollLeft)).toBe(0);

  await page.keyboard.press('End');
  await expect(lastTab).toBeFocused();
  await expect(lastTab).toHaveAttribute('aria-selected', 'true');
  await expect(lastTab).toHaveCSS('outline-style', 'solid');
  await expect.poll(() => tabList.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  expect(browserErrors).toEqual([]);
});

test('Project Workspace: reference text colors and interface contrast targets', async ({ page }) => {
  const contrastRatio = (foreground, background) => {
    const luminance = (color) => {
      const channels = color.match(/[\d.]+/g).slice(0, 3).map(Number).map((channel) => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    };
    const foregroundLuminance = luminance(foreground);
    const backgroundLuminance = luminance(background);
    return (Math.max(foregroundLuminance, backgroundLuminance) + 0.05)
      / (Math.min(foregroundLuminance, backgroundLuminance) + 0.05);
  };

  const inspect = async (selectors) => page.evaluate((targets) => {
    const parse = (color) => color.match(/[\d.]+/g).map(Number);
    return targets.map(({ selector, pseudo, foregroundProperty, backgroundFromParent }) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`Missing contrast audit target: ${selector}`);
      const style = getComputedStyle(element, pseudo || null);
      let backgroundElement = backgroundFromParent ? element.parentElement : element;
      let background = 'rgb(255, 255, 255)';
      for (let current = backgroundElement; current; current = current.parentElement) {
        const color = getComputedStyle(current).backgroundColor;
        const channels = parse(color);
        if (channels.length === 3 || channels[3] > 0) {
          background = color;
          break;
        }
      }
      return {
        selector,
        foreground: style[foregroundProperty || 'color'],
        background,
      };
    });
  }, selectors);

  const assertReadable = async (selectors, minimum = 4.5) => {
    const pairs = await inspect(selectors);
    for (const pair of pairs) {
      const ratio = contrastRatio(pair.foreground, pair.background);
      expect(ratio, `${pair.selector}: ${pair.foreground} on ${pair.background}`).toBeGreaterThanOrEqual(minimum);
      pair.ratio = Number(ratio.toFixed(2));
    }
    return pairs;
  };

  await createWorkspaceTask(page, { title: `Contrast task ${Date.now()}` });
  await page.getByRole('tab', { name: 'ภาพรวม', exact: true }).click();
  await page.locator('.project-detail-header').waitFor();
  await page.locator('.project-detail-nav-button').nth(1).hover();
  const overviewPairs = await assertReadable([
    { selector: '.project-detail-title' },
    { selector: '.project-detail-description' },
    { selector: '.project-detail-status' },
    { selector: '.project-detail-priority' },
    { selector: '.project-detail-category' },
    { selector: '.project-detail-person-label' },
    { selector: '.project-detail-avatar' },
    { selector: '.project-detail-date-icon svg' },
    { selector: '.project-detail-edit-button' },
    { selector: '.project-detail-edit-button svg' },
    { selector: '.project-detail-navigation .project-detail-nav-button:nth-child(2)' },
    { selector: '.project-detail-kpi h2' },
    { selector: '.project-detail-kpi-subtitle' },
    { selector: '.project-detail-status-legend > span' },
    { selector: '.project-detail-task-row-copy > strong' },
    { selector: '.project-detail-task-status' },
    { selector: '.project-detail-task-row .workspace-task-metadata-priority' },
  ]);
  await expect(page.locator('.project-detail-status-legend i').first()).toHaveCSS('background-color', 'rgb(148, 163, 184)');
  // แท็บที่เลือกเป็นสีพื้นตามธีม (--surface-selected) ไม่ใช่ไล่สีแล้ว — ตัวอักษรยังต้องอ่านออก
  const activeTabStyle = await page.locator('.project-detail-navigation .project-detail-nav-button.active').evaluate((element) => ({
    foreground: getComputedStyle(element).color,
    background: getComputedStyle(element).backgroundColor,
  }));
  const activeTabContrast = contrastRatio(activeTabStyle.foreground, activeTabStyle.background);
  expect(activeTabContrast).toBeGreaterThanOrEqual(4.5);
  const statusSegmentColors = await page.locator('.project-detail-status-bar span').evaluateAll((segments) => (
    segments.map((segment) => getComputedStyle(segment).backgroundColor)
  ));
  expect(statusSegmentColors).toContain('rgb(148, 163, 184)');

  await page.getByRole('tab', { name: /^งาน/ }).click();
  await expect(page.locator('.project-detail-nav-button.active')).toHaveCSS('background-image', 'none');
  const taskPairs = await assertReadable([
    { selector: '.project-tasks-row' },
    { selector: '.project-tasks-title-button' },
    { selector: '.project-tasks-status' },
  ]);

  const taskFilterPairs = await assertReadable([
    { selector: '.project-tasks-status-filter' },
  ]);
  await page.locator('.project-tasks-row').first().click();
  const taskDetailPairs = await assertReadable([
    { selector: '.workspace-task-detail h2' },
    { selector: '.workspace-task-detail .task-detail-status' },
    { selector: '.workspace-task-detail-description' },
    { selector: '.workspace-task-detail .workspace-task-actions .btn' },
  ]);
  const taskDetailCloseButton = page.getByRole('button', { name: 'ปิดรายละเอียดงาน' });
  await taskDetailCloseButton.hover();
  await expect(taskDetailCloseButton).toHaveCSS('background-color', 'rgb(234, 240, 249)'); // --blue-tint
  const taskDetailHoverPairs = await assertReadable([
    { selector: '.workspace-task-detail-close' },
  ]);
  await taskDetailCloseButton.click();

  await page.getByRole('tab', { name: /^บอร์ด/ }).click();
  await page.locator('.project-board-task').first().hover();
  const boardPairs = await assertReadable([
    { selector: '.project-board-column-heading strong' },
    { selector: '.project-board-count' },
    { selector: '.project-board-task-title' },
    { selector: '.project-board-assignee' },
    { selector: '.project-board-due-date' },
  ]);
  const boardStatusSegmentColor = await page.locator('.project-board-column.status-not_started').evaluate((column) => (
    getComputedStyle(column).borderTopColor
  ));
  expect(boardStatusSegmentColor).toBe('rgb(148, 163, 184)');
  await page.locator('.project-board-task').first().click();
  const boardTaskDetailPairs = await assertReadable([
    { selector: '.workspace-task-detail .task-detail-status' },
    { selector: '.workspace-task-detail .workspace-task-detail-meta dd' },
  ]);
  await getWorkspaceTaskDetail(page).getByRole('button', { name: 'ปิดรายละเอียดงาน' }).click();

  await page.getByRole('link', { name: /โปรเจกต์/ }).first().click();
  const projectName = `Contrast Empty State Project ${Date.now()}`;
  const addDialog = await openAddModal(page);
  await addDialog.locator('input[placeholder*="ระบุชื่อโปรเจกต์"]').first().fill(projectName);
  await expect(addDialog.getByLabel('เลือก Project Owner')).toBeEnabled();
  await addDialog.getByRole('button', { name: 'บันทึก' }).click();
  await expect(addDialog).not.toBeVisible();
  await page.locator('.project-card-item').filter({ hasText: projectName }).locator('.project-card-navigation-link').click();
  await page.getByRole('tab', { name: 'ภาพรวม', exact: true }).click();
  const overviewEmptyPairs = await assertReadable([
    { selector: '.project-detail-empty' },
  ]);
  await page.getByRole('tab', { name: /^บอร์ด/ }).click();
  const boardEmptyPairs = await assertReadable([
    { selector: '.project-board-column-heading strong' },
  ]);
  await expect(page.locator('.project-board-column-empty').first()).toHaveCSS('color', 'rgb(100, 116, 139)');

  console.log('Project Workspace contrast ratios:', JSON.stringify({
    overview: overviewPairs,
    activeTab: Number(activeTabContrast.toFixed(2)),
    statusSegmentColors,
    tasks: {
      text: taskPairs,
      filters: taskFilterPairs,
    },
    taskDetail: taskDetailPairs,
    taskDetailHover: taskDetailHoverPairs,
    board: boardPairs,
    boardStatusSegmentColor,
    boardTaskDetail: boardTaskDetailPairs,
    overviewEmptyState: overviewEmptyPairs,
    boardEmptyState: boardEmptyPairs,
  }));
});

test('Project Workspace: checklist ownership and Task Review use the required workflow', async ({ page }) => {
  const title = `Checklist and review task ${Date.now()}`;
  await addWorkspaceMember(page, 5, 'emp-001');
  await createWorkspaceTask(page, { projectId: 5, title, assigneeId: 'emp-001', reviewerId: 'emp-009' });
  await openWorkspaceProject(page, 5);
  await page.getByRole('tab', { name: /^งาน/ }).click();

  const taskRow = page.locator('.project-tasks-row').filter({ hasText: title });
  await switchUser(page, 'emp-001');
  await taskRow.click();
  const detailDialog = getWorkspaceTaskDetail(page);
  const checklistTitle = `ตรวจสอบ workflow ${Date.now()}`;
  await detailDialog.getByLabel('เพิ่มรายการ Checklist').fill(checklistTitle);
  await detailDialog.getByRole('button', { name: 'เพิ่ม Checklist' }).click();
  const checklistItem = detailDialog.locator('.workspace-checklist li').filter({ hasText: checklistTitle });
  await checklistItem.getByRole('checkbox').check();
  // ติ๊ก checklist แล้วงานที่ยังไม่เริ่มเปลี่ยนเป็น "กำลังทำ" (กฎเดียวกับเทส Checklist progress transitions status)
  await expect(detailDialog.locator('.task-detail-status')).toContainText('กำลังทำ');

  await detailDialog.getByRole('button', { name: 'ปิดรายละเอียดงาน' }).click();
  await switchUser(page, 'emp-002');
  await taskRow.click();
  const otherMemberDialog = getWorkspaceTaskDetail(page);
  await expect(otherMemberDialog.locator('.workspace-checklist-actions')).toHaveCount(0);
  await expect(otherMemberDialog.locator('.workspace-checklist li input[type="checkbox"]')).toBeDisabled();
  await otherMemberDialog.getByRole('button', { name: 'ปิดรายละเอียดงาน' }).click();

  await switchUser(page, 'emp-008');
  await taskRow.click();
  const ownerDialog = getWorkspaceTaskDetail(page);
  const editableChecklistItem = ownerDialog.locator('.workspace-checklist li').first();
  await editableChecklistItem.getByRole('button', { name: 'แก้ไข' }).click();
  // ฟอร์มแก้รายการมีช่องกำหนดเสร็จ (date) ด้วย — เลือกช่องชื่อด้วย label
  await editableChecklistItem.getByLabel(/^แก้ไขรายการ/).fill(`${checklistTitle} · Owner edit`);
  await editableChecklistItem.getByRole('button', { name: 'บันทึก' }).click();
  await expect(ownerDialog.locator('.workspace-checklist')).toContainText('Owner edit');
  await ownerDialog.getByRole('button', { name: 'ปิดรายละเอียดงาน' }).click();

  await switchUser(page, 'emp-001');
  await taskRow.click();
  const submitDialog = getWorkspaceTaskDetail(page);
  // ไม่มีขั้น "เริ่มงาน" — งานเป็น "กำลังทำ" แล้วตั้งแต่ติ๊ก checklist ข้างบน
  await expect(submitDialog.getByRole('button', { name: 'เริ่มงาน' })).toHaveCount(0);
  await expect(submitDialog.getByRole('button', { name: 'ส่งตรวจ' })).toBeVisible();
  await submitDialog.getByRole('button', { name: 'ส่งตรวจ' }).click();
  await expect(submitDialog.getByText(/ล็อกระหว่างรอตรวจ/)).toBeVisible();
  await expect(submitDialog.getByRole('button', { name: 'แก้ไขงาน' })).toHaveCount(0);
  await submitDialog.getByRole('button', { name: 'ปิดรายละเอียดงาน' }).click();

  await switchUser(page, 'emp-009');
  await taskRow.click();
  const reviewerDialog = getWorkspaceTaskDetail(page);
  await reviewerDialog.getByRole('button', { name: 'อนุมัติ' }).click();
  await confirmWorkspaceTaskAction(page);
  await expect(reviewerDialog.locator('.task-detail-status')).toContainText('เสร็จแล้ว');
  await reviewerDialog.getByRole('button', { name: 'ปิดรายละเอียดงาน' }).click();

  await page.getByRole('tab', { name: /^ประวัติ/ }).click();
  await expect(page.locator('.workspace-reference-activity-list')).toContainText('อนุมัติงาน');
});

test('Project Workspace: request changes and withdrawal require reasons and return Tasks to In Progress', async ({ page }) => {
  const title = `Review changes task ${Date.now()}`;
  await addWorkspaceMember(page, 1, 'emp-001');
  await createWorkspaceTask(page, { title, assigneeId: 'emp-001', reviewerId: 'emp-009' });
  await openWorkspaceProject(page, 1);
  await page.getByRole('tab', { name: /^งาน/ }).click();
  const taskRow = page.locator('.project-tasks-row').filter({ hasText: title });
  await switchUser(page, 'emp-001');
  await taskRow.click();
  let detailDialog = getWorkspaceTaskDetail(page);
  await detailDialog.getByRole('button', { name: 'เริ่มงาน' }).click();
  await detailDialog.getByRole('button', { name: 'ส่งตรวจ' }).click();
  await detailDialog.getByRole('button', { name: 'ปิดรายละเอียดงาน' }).click();

  await switchUser(page, 'emp-009');
  await taskRow.click();
  detailDialog = getWorkspaceTaskDetail(page);
  const requestChanges = detailDialog.getByRole('button', { name: 'ขอแก้ไข' });
  await requestChanges.click();
  await getWorkspaceTaskAction(page).getByLabel(/เหตุผล/).fill('ขอแนบผลทดสอบเพิ่ม');
  await confirmWorkspaceTaskAction(page);
  await expect(detailDialog.locator('.task-detail-status')).toContainText('กำลังทำ');
  await detailDialog.getByRole('button', { name: 'ปิดรายละเอียดงาน' }).click();

  await switchUser(page, 'emp-001');
  await taskRow.click();
  detailDialog = getWorkspaceTaskDetail(page);
  await detailDialog.getByRole('button', { name: 'ส่งตรวจ' }).click();
  await detailDialog.getByRole('button', { name: 'ปิดรายละเอียดงาน' }).click();

  await taskRow.click();
  detailDialog = getWorkspaceTaskDetail(page);
  const withdraw = detailDialog.getByRole('button', { name: 'ถอนจากการตรวจ' });
  await withdraw.click();
  await getWorkspaceTaskAction(page).getByLabel(/เหตุผล/).fill('ต้องปรับข้อมูลก่อนตรวจอีกครั้ง');
  await confirmWorkspaceTaskAction(page);
  await expect(detailDialog.locator('.task-detail-status')).toContainText('กำลังทำ');

  await detailDialog.getByRole('button', { name: 'ปิดรายละเอียดงาน' }).click();
  await page.getByRole('tab', { name: /^ประวัติ/ }).click();
  await expect(page.locator('.workspace-reference-activity-list')).toContainText('ขอแนบผลทดสอบเพิ่ม');
  await expect(page.locator('.workspace-reference-activity-list')).toContainText('ต้องปรับข้อมูลก่อนตรวจอีกครั้ง');
});

test('Project Workspace: Team, Deliverables, Timeline and Activity share project records', async ({ page }) => {
  const deliverableTitle = `Deliverable ${Date.now()}`;
  await page.goto(`${PROJECT_URL}/3`);
  await switchUser(page, 'emp-008');
  await page.getByRole('tab', { name: /^ทีม/ }).click();
  const memberSelect = page.getByLabel('เลือกสมาชิกเพื่อเพิ่ม');
  await memberSelect.selectOption({ index: 1 });
  const memberName = (await memberSelect.locator('option:checked').textContent()).trim().split(' — ')[0];
  await page.getByRole('button', { name: 'เพิ่มเข้าทีม' }).click();
  await expect(page.locator('.workspace-member-row').filter({ hasText: memberName })).toBeVisible();

  await page.getByRole('tab', { name: /^สิ่งที่ส่งมอบ/ }).click();
  await page.getByLabel('ชื่อ/รายละเอียด').fill(deliverableTitle);
  await page.getByRole('button', { name: 'เพิ่ม', exact: true }).click();
  await expect(page.locator('.workspace-deliverable-row').filter({ hasText: deliverableTitle })).toBeVisible();
  await page.locator('.workspace-deliverable-row').filter({ hasText: deliverableTitle })
    .getByRole('button', { name: 'ทำเครื่องหมายส่งมอบแล้ว' }).click();

  const timelineTaskTitle = `Timeline task ${Date.now()}`;
  await createWorkspaceTask(page, { projectId: 3, title: timelineTaskTitle, dueDate: '2026-11-20' });
  await page.getByRole('tab', { name: /^ไทม์ไลน์/ }).click();
  await expect(page.locator('.workspace-reference-timeline-row').filter({ hasText: timelineTaskTitle })).toBeVisible();
  await page.getByRole('tab', { name: /^สิ่งที่ส่งมอบ/ }).click();
  await expect(page.locator('.workspace-deliverable-row').filter({ hasText: deliverableTitle }))
    .toContainText('ส่งมอบแล้ว');
  await page.getByRole('tab', { name: /^ประวัติ/ }).click();
  await expect(page.locator('.workspace-reference-activity-list')).toContainText(deliverableTitle);
  await expect(page.locator('.workspace-reference-activity-list')).toContainText(memberName);
});

test('Project Workspace: reassignment requires a reason and updates the shared Task record', async ({ page }) => {
  const title = `Reassignment task ${Date.now()}`;
  await addWorkspaceMember(page, 3, 'emp-001');
  await addWorkspaceMember(page, 3, 'emp-009');
  await createWorkspaceTask(page, {
    projectId: 3,
    title,
    assigneeId: 'emp-001',
    reviewerId: 'emp-002',
    collaborators: ['emp-009'],
  });
  await openWorkspaceProject(page, 3);
  await switchUser(page, 'emp-008');
  await page.getByRole('tab', { name: /^งาน/ }).click();
  const taskRow = page.locator('.project-tasks-row').filter({ hasText: title });
  await taskRow.click();

  const detail = getWorkspaceTaskDetail(page);
  await detail.getByRole('button', { name: 'เปลี่ยนผู้รับผิดชอบ' }).click();
  const action = getWorkspaceTaskAction(page);
  await action.getByLabel('ผู้รับผิดชอบใหม่').selectOption('emp-009');
  await action.getByLabel(/เหตุผล/).fill('ปรับสมดุลภาระงาน');
  await confirmWorkspaceTaskAction(page);
  await expect(detail.locator('.workspace-task-detail-meta dd').first()).toContainText('Korn Tawonphon');
  await expect(detail.locator('.workspace-task-detail-meta dd').nth(1)).toHaveText('ไม่มี');
  await detail.getByRole('button', { name: 'ปิดรายละเอียดงาน' }).click();

  await page.getByRole('tab', { name: /^ประวัติ/ }).click();
  await expect(page.locator('.workspace-reference-activity-list')).toContainText('ปรับสมดุลภาระงาน');
  await expect(page.locator('.workspace-reference-activity-list')).toContainText('เปลี่ยนผู้รับผิดชอบ');
});

test('Workload: คนที่มีงานเลยกำหนด 2 งานเป็น "งานเกิน" อยู่บนสุด คลิกแล้วเห็นงานและเปิดงานในโปรเจกต์ได้', async ({ page }) => {
  const stamp = Date.now();
  await addWorkspaceMember(page, 3, 'emp-001');
  // งานใหญ่ 2 งานเลยกำหนด = เลยกำหนดรวม 16 แต้ม (เกณฑ์งานเกิน ≥ 8 แต้ม)
  await createWorkspaceTask(page, { projectId: 3, title: `Overdue A ${stamp}`, assigneeId: 'emp-001', reviewerId: 'emp-008', dueDate: '2026-01-10', size: 'ใหญ่' });
  await createWorkspaceTask(page, { projectId: 3, title: `Overdue B ${stamp}`, assigneeId: 'emp-001', reviewerId: 'emp-008', dueDate: '2026-01-12', size: 'ใหญ่' });

  await page.locator('.project-detail-breadcrumb a').click();
  await page.getByRole('link', { name: 'Workload', exact: true }).first().click();
  // ข้อมูลตัวอย่างมีคนงานเกินอยู่แล้ว — หาแถวของ Kittipat แล้วเช็กว่าอยู่ในกลุ่ม "งานเกิน" (กลุ่มบนสุด)
  const top = page.locator('.workload-member').filter({ hasText: 'Kittipat Samran' });
  await expect(top.locator('.workload-level')).toHaveAttribute('data-level', 'over');
  const levels = await page.locator('.workload-member .workload-level').evaluateAll((items) => items.map((item) => item.dataset.level));
  const order = { over: 0, heavy: 1, normal: 2, free: 3 };
  expect([...levels].sort((x, y) => order[x] - order[y])).toEqual(levels);
  // แถวแสดงเหตุผลแรก — อาจเป็น "x เท่าของค่ากลาง" หรือ "เลยกำหนด n งาน (x แต้ม)" แล้วแต่ข้อไหนเข้าก่อน
  await expect(top.locator('.workload-member-level small')).toHaveText(/เท่าของค่ากลาง|เลยกำหนด \d+ งาน \(\d+(\.\d)? แต้ม\)/);
  await expect(top.locator('.workload-points b')).toHaveText(/\d+/);

  await top.locator('.workload-member-row').click();
  const taskButton = top.getByRole('button', { name: new RegExp(`Overdue A ${stamp}`) });
  await expect(taskButton).toContainText('เลยกำหนด');
  await expect(taskButton).toContainText('ใหญ่ · 8 แต้ม');
  await taskButton.click();
  await expect(page).toHaveURL(/\/projects\/3$/);
  await expect(getWorkspaceTaskDetail(page).getByRole('heading', { name: `Overdue A ${stamp}` })).toBeVisible();
});

test('Project Workspace: creating and deleting a Task updates the same Board and Activity records', async ({ page }) => {
  const title = `Workspace CRUD Task ${Date.now()}`;
  await page.goto(`${PROJECT_URL}/1`);
  await addWorkspaceMember(page, 1, 'emp-001');
  await switchUser(page, 'emp-008');
  await page.getByRole('tab', { name: /^งาน/ }).click();
  await page.getByRole('button', { name: 'เพิ่มงาน', exact: true }).click();
  const formDialog = page.getByRole('dialog').last();
  await formDialog.locator('#workspace-task-title').fill(title);
  await openMoreTaskOptions(formDialog);
  await formDialog.locator('#workspace-task-category').fill('Workspace');
  await formDialog.locator('#workspace-task-assignee').selectOption('emp-008');
  await formDialog.locator('#workspace-task-reviewer').selectOption('emp-001');
  await formDialog.locator('#workspace-task-due').fill('2026-12-20');
  await formDialog.getByRole('button', { name: 'สร้างงาน' }).click();
  await expect(page.locator('.project-tasks-row').filter({ hasText: title })).toBeVisible();

  await page.getByRole('tab', { name: /^บอร์ด/ }).click();
  const toDoColumn = page.locator('.project-board-column[data-status="not_started"]');
  const taskCard = toDoColumn.getByRole('button', { name: `เปิดรายละเอียดงาน ${title}` });
  await expect(taskCard).toBeVisible();
  await taskCard.click();
  const taskDetail = getWorkspaceTaskDetail(page);
  await taskDetail.getByRole('button', { name: 'ลบงาน' }).click();
  await confirmWorkspaceTaskAction(page);
  await expect(page.locator('.project-board-task').filter({ hasText: title })).toHaveCount(0);
  await page.getByRole('tab', { name: /^งาน/ }).click();
  await expect(page.locator('.project-tasks-row').filter({ hasText: title })).toHaveCount(0);
  await page.getByRole('tab', { name: /^ประวัติ/ }).click();
  await expect(page.locator('.workspace-reference-activity-list')).toContainText(title);
});

test('Project Workspace: unfinished primary Tasks show the inline removal notice', async ({ page }) => {
  const title = `Member removal task ${Date.now()}`;
  await addWorkspaceMember(page, 3, 'emp-001');
  await addWorkspaceMember(page, 3, 'emp-009');
  await createWorkspaceTask(page, { projectId: 3, title, assigneeId: 'emp-001', reviewerId: 'emp-002' });
  await openWorkspaceProject(page, 3);
  await switchUser(page, 'emp-008');
  await page.getByRole('tab', { name: /^ทีม/ }).click();
  await page.getByLabel('เลือก Team Leader').selectOption('emp-009');
  const leadDialog = page.getByRole('dialog').last();
  await leadDialog.getByLabel('เหตุผลการเปลี่ยน Team Leader').fill('ตั้ง Team Lead สำหรับตรวจปุ่มล็อก');
  await leadDialog.getByRole('button', { name: 'ยืนยัน' }).click();
  const lockedControls = page.locator('.workspace-member-remove:disabled');
  await expect(lockedControls).toHaveCount(2);
  await expect(lockedControls).toHaveText(['ล็อก', 'ล็อก']);

  const memberRow = page.locator('.workspace-member-row').filter({ hasText: 'Kittipat Samran' });
  await memberRow.getByRole('button', { name: 'นำ Kittipat Samran ออกจากทีม' }).click();

  const notice = page.locator('.workspace-team-removal-notice');
  await expect(notice).toContainText('ยังนำ Kittipat Samran ออกจากทีมไม่ได้');
  await expect(notice.locator('li')).toHaveText(title);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await notice.getByRole('button', { name: 'ไปที่หน้างาน' }).click();
  await expect(page.getByRole('tab', { name: /^งาน/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.project-tasks-row').filter({ hasText: title })).toBeVisible();

  await page.getByRole('tab', { name: /^ทีม/ }).click();
  await expect(notice).toBeVisible();
  await notice.getByRole('button', { name: 'ปิด' }).click();
  await expect(notice).toHaveCount(0);
});

test('Project Workspace: collaborator-only Tasks do not block member removal', async ({ page }) => {
  const title = `Member removal collaborator ${Date.now()}`;
  await addWorkspaceMember(page, 3, 'emp-001');
  await addWorkspaceMember(page, 3, 'emp-009');
  await createWorkspaceTask(page, {
    projectId: 3,
    title,
    assigneeId: 'emp-009',
    reviewerId: 'emp-002',
    collaborators: ['emp-001'],
  });
  await openWorkspaceProject(page, 3);
  await switchUser(page, 'emp-008');
  await page.getByRole('tab', { name: /^ทีม/ }).click();

  const memberRow = page.locator('.workspace-member-row').filter({ hasText: 'Kittipat Samran' });
  await memberRow.getByRole('button', { name: 'นำ Kittipat Samran ออกจากทีม' }).click();
  await expect(memberRow).toHaveCount(0);

  await page.getByRole('tab', { name: /^งาน/ }).click();
  const taskRow = page.locator('.project-tasks-row').filter({ hasText: title });
  await expect(taskRow).toContainText('Korn Tawonphon');
  await taskRow.click();
  const detail = getWorkspaceTaskDetail(page);
  await expect(detail.locator('.workspace-task-detail-meta')).toContainText('ผู้ร่วมงาน');
  await expect(detail.locator('.workspace-task-detail-meta dd').first()).toContainText('Korn Tawonphon');
  await expect(detail.locator('.workspace-task-detail-meta dd').nth(1)).toHaveText('ไม่มี');
});

test('Project Workspace: Project Closure requires Owner review, Team Leader approval, then Owner closure', async ({ page }) => {
  const projectName = `Closure Workflow ${Date.now()}`;
  const addDialog = await openAddModal(page);
  await addDialog.locator('input[placeholder*="ระบุชื่อโปรเจกต์"]').first().fill(projectName);
  const ownerSelect = addDialog.getByLabel('เลือก Project Owner');
  await expect(ownerSelect).toBeEnabled();
  const ownerId = await ownerSelect.inputValue();
  await addDialog.getByRole('button', { name: 'บันทึก' }).click();
  await expect(addDialog).not.toBeVisible();

  const projectLink = page.locator('.project-card-item').filter({ hasText: projectName }).locator('.project-card-navigation-link');
  const projectId = (await projectLink.getAttribute('href')).split('/').pop();
  await projectLink.click();
  await switchUser(page, ownerId);
  await page.getByRole('tab', { name: /^ทีม/ }).click();
  const leaderId = ownerId === 'emp-008' ? 'emp-009' : 'emp-008';
  await page.getByLabel('เลือก Team Leader').selectOption(leaderId);
  await page.getByLabel('เหตุผลการเปลี่ยน Team Leader').fill('กำหนดผู้อนุมัติการปิดโปรเจกต์');
  await page.getByRole('dialog').last().getByRole('button', { name: 'ยืนยัน' }).click();
  await page.getByRole('tab', { name: /^ภาพรวม/ }).click();

  const closure = page.locator('.workspace-closure');
  await expect(closure.getByRole('button', { name: 'ส่งขออนุมัติปิดโปรเจกต์' })).toBeDisabled();
  await expect(closure.locator('.project-detail-closure-copy').first()).toContainText('งาน 0/0');
  await createWorkspaceTask(page, {
    projectId,
    title: `Closure task ${Date.now()}`,
    assigneeId: ownerId,
    reviewerId: leaderId,
    actorId: ownerId,
  });
  const taskRow = page.locator('.project-tasks-row').first();
  await taskRow.click();
  let taskDetail = getWorkspaceTaskDetail(page);
  await taskDetail.getByRole('button', { name: 'เริ่มงาน' }).click();
  await taskDetail.getByRole('button', { name: 'ส่งตรวจ' }).click();
  await taskDetail.getByRole('button', { name: 'ปิดรายละเอียดงาน' }).click();
  await switchUser(page, leaderId);
  await taskRow.click();
  taskDetail = getWorkspaceTaskDetail(page);
  await taskDetail.getByRole('button', { name: 'อนุมัติ' }).click();
  await confirmWorkspaceTaskAction(page);
  await taskDetail.getByRole('button', { name: 'ปิดรายละเอียดงาน' }).click();
  await page.getByRole('tab', { name: /^ภาพรวม/ }).click();
  await switchUser(page, ownerId);

  // ขั้นตอนใหม่: Owner ส่งครั้งเดียว → Team Lead อนุมัติ = ปิดทันที (เดิม 5 ขั้น ยืนยันทุกขั้น)
  await expect(closure.getByRole('button', { name: 'ส่งขออนุมัติปิดโปรเจกต์' })).toBeEnabled();
  await closure.getByRole('button', { name: 'ส่งขออนุมัติปิดโปรเจกต์' }).click();
  await page.getByRole('dialog').last().getByRole('button', { name: 'ยืนยัน' }).click();

  await switchUser(page, leaderId);
  await closure.getByRole('button', { name: 'อนุมัติและปิดโปรเจกต์' }).click();
  await page.getByRole('dialog').last().getByRole('button', { name: 'ยืนยัน' }).click();

  await expect(page.locator('.project-detail-status')).toHaveClass(/status-done/);
  await expect(closure.locator('.workspace-closure-complete')).toBeVisible();
  await page.getByRole('tab', { name: /^ประวัติ/ }).click();
  await expect(page.locator('.workspace-reference-activity-list')).toContainText('ปิดโปรเจกต์');

  // งานอัปเดตหลังปิด: สมาชิกเพิ่มงานใหม่ → โปรเจกต์เปิดใหม่เป็นกำลังดำเนินการ และต้องขอปิดใหม่
  await page.getByRole('tab', { name: /^งาน/ }).click();
  await page.getByRole('button', { name: 'เพิ่มงาน', exact: true }).click();
  const dialog = page.getByRole('dialog').last();
  await expect(dialog.getByTestId('task-form-reopen-notice')).toBeVisible();
  await dialog.locator('#workspace-task-title').fill(`Update after close ${Date.now()}`);
  await dialog.locator('#workspace-task-assignee').selectOption(ownerId);
  await dialog.locator('#workspace-task-reviewer').selectOption(leaderId);
  await dialog.locator('#workspace-task-due').fill('2026-12-20');
  await dialog.getByRole('button', { name: 'สร้างงาน' }).click();
  await expect(page.locator('.project-detail-status')).toHaveClass(/status-in_progress/);
  await page.getByRole('tab', { name: /^ภาพรวม/ }).click();
  await expect(closure.locator('.workspace-closure-complete')).toHaveCount(0);
  await page.getByRole('tab', { name: /^ประวัติ/ }).click();
  await expect(page.locator('.workspace-reference-activity-list')).toContainText('เปิดโปรเจกต์');
});

test('Project Workspace: task metadata edits appear in all views and support filters', async ({ page }) => {
  await addWorkspaceMember(page, 5, 'emp-001');
  await addWorkspaceMember(page, 5, 'emp-002');
  const title = `Workspace metadata ${Date.now()}`;
  const taskRow = await createWorkspaceTask(page, {
    projectId: 5,
    title,
    assigneeId: 'emp-002',
    collaborators: ['emp-001'],
    priority: 'urgent',
  });
  await expect(taskRow.locator('.workspace-task-metadata')).toContainText('เร่งด่วน');
  await expect(taskRow.locator('.workspace-task-metadata-priority')).toHaveCSS('background-color', 'rgb(255, 228, 230)');
  await expect(taskRow.locator('.workspace-task-metadata-priority')).toHaveCSS('color', 'rgb(138, 16, 48)');

  // UX-09: แก้รายละเอียดผ่านฟอร์ม "แก้ไขงาน" ที่เดียว (หน้าทำงานไม่มี panel แก้ซ้ำแล้ว)
  await taskRow.click();
  await switchUser(page, 'emp-003');
  await expect(getWorkspaceTaskDetail(page).getByRole('button', { name: 'แก้ไขงาน' })).toHaveCount(0);
  await switchUser(page, 'emp-002');
  await getWorkspaceTaskDetail(page).getByRole('button', { name: 'แก้ไขงาน' }).click();
  const editDialog = page.getByRole('dialog').last();
  await editDialog.locator('#workspace-task-priority').selectOption('high');
  await editDialog.locator('#workspace-task-start').fill('2026-12-01');
  await editDialog.locator('#workspace-task-due').fill('2026-11-30');
  await expect(editDialog.getByRole('button', { name: 'บันทึกงาน' })).toBeDisabled();
  await expect(editDialog.locator('.workspace-task-modal-footer')).toContainText('แก้วันที่ให้ถูกต้อง');
  await editDialog.locator('#workspace-task-due').fill('2026-12-18');
  await editDialog.locator('.workspace-task-collaborators').getByRole('button', { name: /Korn/ }).click();
  await openMoreTaskOptions(editDialog);
  await editDialog.locator('#workspace-task-label-name').fill('Workspace review label');
  await editDialog.getByRole('button', { name: 'สร้างป้าย' }).click();
  await editDialog.locator('#workspace-task-attachments').setInputFiles({
    name: 'workspace-attachment.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('workspace attachment'),
  });
  await editDialog.getByRole('button', { name: 'บันทึกงาน' }).click();
  await expect(editDialog).toHaveCount(0);

  await taskRow.click();
  const workPage = page.locator('.workspace-task-detail');
  await expect(workPage.locator('.workspace-task-details-panel')).toHaveCount(0);
  const priorityBadge = workPage.locator('.workspace-task-detail-meta .workspace-priority-badge.priority-high');
  await expect(priorityBadge).toHaveCSS('background-color', 'rgb(255, 235, 200)');
  await expect(priorityBadge).toHaveCSS('color', 'rgb(122, 58, 6)');
  await workPage.locator('.workspace-task-history-panel > summary').click();
  await expect(workPage.locator('.workspace-task-history')).toContainText('แก้ไขรายละเอียดงาน');
  await getWorkspaceTaskDetail(page).getByRole('button', { name: 'ปิดรายละเอียดงาน' }).click();

  const metadata = taskRow.locator('.workspace-task-metadata');
  await expect(metadata).toContainText('สูง');
  await expect(metadata).toContainText('Workspace review label');
  await expect(metadata.locator('.workspace-task-metadata-collaborators [data-person-id="emp-001"]')).toHaveCount(1);
  await expect(metadata.locator('.workspace-task-metadata-attachments')).toContainText('1');

  await page.locator('#workspace-task-search').fill('does not match');
  await expect(page.locator('.project-tasks-row')).toHaveCount(0);
  await page.locator('#workspace-task-search').fill(title);
  await page.locator('#workspace-task-priority-filter').selectOption('high');
  const labelFilter = page.locator('#workspace-task-label-filter');
  await labelFilter.selectOption({ label: 'Workspace review label' });
  await expect(taskRow).toBeVisible();
  await page.getByRole('button', { name: 'ล้างตัวกรอง' }).click();
  await expect(page.locator('#workspace-task-search')).toHaveValue('');
  await expect(page.locator('#workspace-task-priority-filter')).toHaveValue('all');
  await expect(labelFilter).toHaveValue('all');

  await page.getByRole('tab', { name: /^บอร์ด/ }).click();
  const boardCard = page.locator('.project-board-task').filter({ hasText: title });
  await expect(boardCard.locator('.workspace-task-metadata')).toContainText('Workspace review label');
  await page.getByRole('tab', { name: /^ภาพรวม/ }).click();
  const previewRow = page.locator('.project-detail-task-row').filter({ hasText: title });
  await expect(previewRow.locator('.workspace-task-metadata')).toContainText('Workspace review label');
  await page.getByRole('tab', { name: /^ประวัติ/ }).click();
  await expect(page.locator('.workspace-reference-activity-list')).toContainText(title);
  await expect(page.locator('.workspace-reference-activity-list')).toContainText('แก้ไขรายละเอียดงาน');
});

test('Project Workspace: owner returns a reviewed task with a reason from the board', async ({ page }) => {
  const title = `Owner review return ${Date.now()}`;
  await addWorkspaceMember(page, 5, 'emp-002', 'emp-008');
  await addWorkspaceMember(page, 5, 'emp-009', 'emp-008');
  await createWorkspaceTask(page, {
    projectId: 5,
    title,
    assigneeId: 'emp-002',
    reviewerId: 'emp-009',
  });

  await page.getByRole('tab', { name: /^บอร์ด/ }).click();
  const review = page.locator('.project-board-column[data-status="pending_review"]');
  const inProgress = page.locator('.project-board-column[data-status="in_progress"]');
  const todo = page.locator('.project-board-column[data-status="not_started"]');
  await todo.getByRole('button', { name: `เปิดรายละเอียดงาน ${title}` }).dragTo(inProgress);
  await inProgress.getByRole('button', { name: `เปิดรายละเอียดงาน ${title}` }).dragTo(review);
  await review.getByRole('button', { name: `เปิดรายละเอียดงาน ${title}` }).dragTo(inProgress);

  const action = getWorkspaceTaskAction(page);
  await expect(action).toContainText('ถอนงาน');
  await expect(action.locator('#workspace-task-action-reason')).toBeVisible();
  await action.locator('#workspace-task-action-reason').fill('Owner returns task for more work');
  await action.getByRole('button', { name: 'ยืนยัน' }).click();
  await expect(getWorkspaceTaskDetail(page).locator('.task-detail-status')).toContainText('กำลัง');
});

test('Project Workspace: Work Page editing follows assignee permissions and task locks', async ({ page }) => {
  // UX-09: แก้รายละเอียดผ่านปุ่ม "แก้ไขงาน" ที่เดียว — ปุ่มโผล่เฉพาะคนที่มีสิทธิ์ และหายเมื่องานถูกล็อก (รอตรวจ / เสร็จ)
  await addWorkspaceMember(page, 1, 'emp-002');
  const title = `Workspace detail permissions ${Date.now()}`;
  const taskRow = await createWorkspaceTask(page, { title, assigneeId: 'emp-002', reviewerId: 'emp-009' });
  await switchUser(page, 'emp-003');
  await taskRow.click();
  let detail = getWorkspaceTaskDetail(page);
  let workPage = page.locator('.workspace-task-detail');
  await expect(workPage.locator('.workspace-task-details-panel')).toHaveCount(0);
  await expect(workPage.getByRole('button', { name: 'แก้ไขงาน' })).toHaveCount(0);

  await switchUser(page, 'emp-002');
  detail = getWorkspaceTaskDetail(page);
  await expect(detail.getByRole('button', { name: 'แก้ไขงาน' })).toBeVisible();
  await detail.getByRole('button', { name: 'เริ่มงาน' }).click();
  await detail.getByRole('button', { name: 'ส่งตรวจ' }).click();
  await expect(detail.getByRole('button', { name: 'แก้ไขงาน' })).toHaveCount(0);

  await switchUser(page, 'emp-009');
  detail = getWorkspaceTaskDetail(page);
  await detail.getByRole('button', { name: 'อนุมัติ' }).click();
  await confirmWorkspaceTaskAction(page);
  await expect(detail.getByRole('button', { name: 'แก้ไขงาน' })).toHaveCount(0);
  workPage = page.locator('.workspace-task-detail');
  await expect(workPage.getByRole('button', { name: 'แก้ไขงาน' })).toHaveCount(0);
});

test('Project Workspace: selected task details and Work Page fit desktop, tablet, and mobile', async ({ page }) => {
  const title = `Workspace responsive details ${Date.now()}`;
  const taskRow = await createWorkspaceTask(page, { title });
  await taskRow.click();

  for (const width of [1360, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    const detail = getWorkspaceTaskDetail(page);
    await expect(detail.getByRole('heading', { name: title })).toBeVisible();
    const layout = await page.evaluate(() => ({
      viewport: window.innerWidth,
      scroll: document.documentElement.scrollWidth,
      main: document.querySelector('.project-tasks-main').getBoundingClientRect().toJSON(),
      detail: document.querySelector('.workspace-task-detail').getBoundingClientRect().toJSON(),
    }));
    expect(layout.scroll).toBeLessThanOrEqual(layout.viewport);
    expect(layout.detail.right).toBeLessThanOrEqual(layout.viewport + 1);
    if (width <= 991) expect(layout.detail.top).toBeGreaterThanOrEqual(layout.main.bottom - 1);

    const workPage = page.locator('.workspace-task-detail');
    await expect(workPage.getByRole('heading', { name: 'ระยะเวลาแต่ละสถานะ' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(getWorkspaceTaskDetail(page).getByRole('heading', { name: title })).toBeVisible();
  }
});

test('Project Workspace: Checklist progress transitions status without duplicate history', async ({ page }) => {
  const title = `Checklist status ${Date.now()}`;
  const firstItem = `Checklist first ${Date.now()}`;
  const secondItem = `Checklist second ${Date.now()}`;
  const taskRow = await createWorkspaceTask(page, { projectId: 5, title });
  await taskRow.click();
  let detail = getWorkspaceTaskDetail(page);

  for (const itemTitle of [firstItem, secondItem]) {
    await detail.getByLabel('เพิ่มรายการ Checklist').fill(itemTitle);
    await detail.getByRole('button', { name: 'เพิ่ม Checklist' }).click();
  }
  await expect(detail.locator('.task-detail-status')).toHaveClass(/status-not_started/);

  const firstCheckbox = detail.locator('.workspace-checklist li').filter({ hasText: firstItem }).getByRole('checkbox');
  const secondCheckbox = detail.locator('.workspace-checklist li').filter({ hasText: secondItem }).getByRole('checkbox');
  await firstCheckbox.check();
  await expect(detail.locator('.task-detail-status')).toHaveClass(/status-in_progress/);
  await expect(taskRow.locator('.project-tasks-status')).toHaveClass(/status-in_progress/);

  await page.getByRole('tab', { name: /^ภาพรวม/ }).click();
  let overviewRow = page.locator('.project-detail-task-row').filter({ hasText: title });
  await expect(overviewRow.locator('.project-detail-task-status')).toHaveClass(/status-in_progress/);
  await page.getByRole('tab', { name: /^บอร์ด/ }).click();
  await expect(page.locator('.project-board-column[data-status="in_progress"] .project-board-task').filter({ hasText: title })).toBeVisible();
  await page.getByRole('tab', { name: /^งาน/ }).click();
  detail = getWorkspaceTaskDetail(page);

  await detail.locator('.workspace-checklist li').filter({ hasText: secondItem }).getByRole('checkbox').check();
  await expect(detail.locator('.task-detail-status')).toHaveClass(/status-in_progress/);
  await detail.locator('.workspace-checklist li').filter({ hasText: firstItem }).getByRole('checkbox').uncheck();
  await expect(detail.locator('.task-detail-status')).toHaveClass(/status-in_progress/);
  await page.getByRole('tab', { name: /^ประวัติ/ }).click();
  const startEventText = `เปลี่ยนสถานะงาน “${title}” เป็นกำลังทำโดยอัตโนมัติตามเช็กลิสต์`;
  const startEvents = page.locator('.workspace-reference-activity-row').filter({ hasText: startEventText });
  await expect(startEvents).toHaveCount(1);

  await page.getByRole('tab', { name: /^งาน/ }).click();
  detail = getWorkspaceTaskDetail(page);
  await detail.locator('.workspace-checklist li').filter({ hasText: secondItem }).getByRole('checkbox').uncheck();
  await expect(detail.locator('.task-detail-status')).toHaveClass(/status-not_started/);
  await expect(taskRow.locator('.project-tasks-status')).toHaveClass(/status-not_started/);

  await page.getByRole('tab', { name: /^ภาพรวม/ }).click();
  overviewRow = page.locator('.project-detail-task-row').filter({ hasText: title });
  await expect(overviewRow.locator('.project-detail-task-status')).toHaveClass(/status-not_started/);
  await page.getByRole('tab', { name: /^บอร์ด/ }).click();
  await expect(page.locator('.project-board-column[data-status="not_started"] .project-board-task').filter({ hasText: title })).toBeVisible();
  await page.getByRole('tab', { name: /^งาน/ }).click();
  detail = getWorkspaceTaskDetail(page);
  await detail.locator('.workspace-checklist li').filter({ hasText: firstItem }).getByRole('checkbox').check();
  await expect(detail.locator('.task-detail-status')).toHaveClass(/status-in_progress/);

  await page.getByRole('tab', { name: /^ประวัติ/ }).click();
  await expect(startEvents).toHaveCount(2);
  await expect(page.locator('.workspace-reference-activity-row').filter({ hasText: `เปลี่ยนสถานะงาน “${title}” เป็นยังไม่เริ่มโดยอัตโนมัติตามเช็กลิสต์` })).toHaveCount(1);
});

test('Project Workspace: Checklist progress never overrides review or completed status', async ({ page }) => {
  const title = `Checklist locked status ${Date.now()}`;
  const checklistTitle = `Checklist locked item ${Date.now()}`;
  const taskRow = await createWorkspaceTask(page, { title });
  await taskRow.click();
  let detail = getWorkspaceTaskDetail(page);
  await detail.getByLabel('เพิ่มรายการ Checklist').fill(checklistTitle);
  await detail.getByRole('button', { name: 'เพิ่ม Checklist' }).click();
  await detail.locator('.workspace-checklist li').filter({ hasText: checklistTitle }).getByRole('checkbox').check();
  await expect(detail.locator('.task-detail-status')).toHaveClass(/status-in_progress/);

  await detail.getByRole('button', { name: 'ส่งตรวจ' }).click();
  await expect(detail.locator('.task-detail-status')).toHaveClass(/status-pending_review/);
  await expect(detail.locator('.workspace-checklist li').filter({ hasText: checklistTitle }).getByRole('checkbox')).toBeDisabled();

  await switchUser(page, 'emp-009');
  detail = getWorkspaceTaskDetail(page);
  await detail.getByRole('button', { name: 'อนุมัติ' }).click();
  await confirmWorkspaceTaskAction(page);
  await expect(detail.locator('.task-detail-status')).toHaveClass(/status-completed/);
  await expect(detail.locator('.workspace-checklist li').filter({ hasText: checklistTitle }).getByRole('checkbox')).toBeDisabled();
  await expect(taskRow.locator('.project-tasks-status')).toHaveClass(/status-completed/);
});

test('Project Workspace and Task Work Page history lists scroll within bounded sections', async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 900 });
  const title = `Scrollable history ${Date.now()}`;
  const taskRow = await createWorkspaceTask(page, { title });
  await taskRow.click();
  const detail = getWorkspaceTaskDetail(page);
  for (let index = 0; index < 12; index += 1) {
    await detail.getByLabel('เพิ่มรายการ Checklist').fill(`History checklist ${index}`);
    await detail.getByRole('button', { name: 'เพิ่ม Checklist' }).click();
  }

  // ประวัติพับไว้ใน <details> — กางก่อน (แผงเดียว ไม่มีหน้าทำงานแยกแล้ว)
  await detail.locator('.workspace-task-history-panel > summary').click();
  const workHistory = detail.locator('.workspace-task-history');
  const workMetrics = await workHistory.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
  }));
  expect(workMetrics.scrollHeight).toBeGreaterThan(workMetrics.clientHeight);
  expect(workMetrics.clientHeight).toBeLessThanOrEqual(420);
  const workHeading = page.getByRole('heading', { name: 'ประวัติของงานนี้' });
  const workHeadingTop = await workHeading.evaluate((element) => element.getBoundingClientRect().top);
  await workHistory.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  expect(await workHistory.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  expect(await workHeading.evaluate((element) => element.getBoundingClientRect().top)).toBe(workHeadingTop);

  await page.setViewportSize({ width: 390, height: 640 });
  const narrowWorkMetrics = await workHistory.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
    overflowY: getComputedStyle(element).overflowY,
  }));
  expect(narrowWorkMetrics.scrollHeight).toBeGreaterThan(narrowWorkMetrics.clientHeight);
  expect(narrowWorkMetrics.clientHeight).toBeLessThanOrEqual(360);
  expect(narrowWorkMetrics.overflowY).toBe('auto');

  await page.getByRole('tab', { name: /^ประวัติ/ }).click();
  const projectHistory = page.locator('.workspace-reference-activity-list');
  const projectMetrics = await projectHistory.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
    overflowY: getComputedStyle(element).overflowY,
  }));
  expect(projectMetrics.scrollHeight).toBeGreaterThan(projectMetrics.clientHeight);
  expect(projectMetrics.clientHeight).toBeLessThanOrEqual(360);
  expect(projectMetrics.overflowY).toBe('auto');
  const projectHeading = page.getByRole('heading', { name: 'ประวัติการดำเนินการ' });
  const projectHeadingTop = await projectHeading.evaluate((element) => element.getBoundingClientRect().top);
  await projectHistory.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  expect(await projectHistory.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  expect(await projectHeading.evaluate((element) => element.getBoundingClientRect().top)).toBe(projectHeadingTop);
});

test('Project Workspace: a project with deliverables can be closed once tasks and deliverables are done (UX-01)', async ({ page }) => {
  // โปรเจกต์ 1: Owner = emp-008, Team Lead = emp-009, มีสิ่งส่งมอบ 3 รายการ — เดิมปิดไม่ได้เพราะไม่มีปุ่มตรวจสิ่งส่งมอบ
  await openWorkspaceProject(page, 1);
  await switchUser(page, 'emp-008');
  await page.getByRole('tab', { name: /^บอร์ด/ }).click();
  const done = page.locator('.project-board-column[data-status="completed"]');
  for (const status of ['not_started', 'in_progress', 'pending_review']) {
    const column = page.locator(`.project-board-column[data-status="${status}"]`);
    // จำกัดรอบ — ถ้าลากไม่ไป เทสต้อง fail ที่ assertion ด้านล่าง ไม่ใช่วนจนหมดเวลา
    for (let guard = 0; guard < 10 && await column.locator('.project-board-task').count(); guard += 1) {
      const card = column.locator('.project-board-task').first();
      if (status === 'not_started') await card.dragTo(page.locator('.project-board-column[data-status="in_progress"]'));
      else if (status === 'in_progress') await card.dragTo(page.locator('.project-board-column[data-status="pending_review"]'));
      else await card.dragTo(done);
    }
  }
  await expect(done.locator('.project-board-count')).toHaveText('8');

  await page.getByRole('tab', { name: /^สิ่งที่ส่งมอบ/ }).click();
  const markButtons = page.getByRole('button', { name: 'ทำเครื่องหมายส่งมอบแล้ว' });
  for (let guard = 0; guard < 10 && await markButtons.count(); guard += 1) await markButtons.first().click();
  await expect(page.locator('.workspace-count-pill')).toContainText('ส่งมอบแล้ว 3/3');

  await page.getByRole('tab', { name: /^ภาพรวม/ }).click();
  const closure = page.locator('.workspace-closure');
  await closure.getByRole('button', { name: 'ส่งขออนุมัติปิดโปรเจกต์' }).click();
  await page.getByRole('dialog').last().getByRole('button', { name: 'ยืนยัน' }).click();
  await switchUser(page, 'emp-009');
  await closure.getByRole('button', { name: 'อนุมัติและปิดโปรเจกต์' }).click();
  await page.getByRole('dialog').last().getByRole('button', { name: 'ยืนยัน' }).click();
  await expect(page.locator('.project-detail-status')).toHaveClass(/status-done/);
});

// ─────────────────────────────────────────────────────────────────────────────
// ข้อมูลสำหรับผู้บริหาร — ได้จากการกดปุ่มปกติ ไม่ต้องกรอกเพิ่ม (utils/executiveMetrics.js)
// ─────────────────────────────────────────────────────────────────────────────

test('Executive data: ระบบจับเวลาแต่ละสถานะเอง และสรุประยะเวลารวมเมื่องานผ่านการตรวจ', async ({ page }) => {
  const title = `Status durations ${Date.now()}`;
  const taskRow = await createWorkspaceTask(page, { projectId: 1, title });
  await taskRow.click();
  let detail = getWorkspaceTaskDetail(page);
  await detail.getByRole('button', { name: 'เริ่มงาน' }).click();
  await detail.getByRole('button', { name: 'ส่งตรวจ' }).click();
  await expect(detail.locator('.workspace-status-badge')).toHaveText('รอตรวจ');

  let workPage = page.locator('.workspace-task-detail');
  await expect(workPage.locator('.workspace-task-durations .is-current')).toContainText('รอตรวจ');
  await expect(workPage.getByText('สรุปเวลารวมจะแสดงเมื่องานผ่านการตรวจ')).toBeVisible();

  await switchUser(page, 'emp-009');
  detail = getWorkspaceTaskDetail(page);
  await detail.getByRole('button', { name: 'อนุมัติ' }).click();
  await confirmWorkspaceTaskAction(page);
  workPage = page.locator('.workspace-task-detail');
  const durations = workPage.locator('.workspace-task-durations');
  for (const label of ['ยังไม่เริ่ม', 'กำลังทำ', 'รอตรวจ']) await expect(durations).toContainText(label);
  await expect(durations.locator('.is-current')).toHaveCount(0);
  await expect(workPage.locator('#workspace-task-time-heading + span')).toContainText('รวม');

  // หน้ารายงานใช้เวลาเฉลี่ยของงานที่เสร็จแล้ว
  await page.locator('.project-detail-breadcrumb a').click();
  await page.getByRole('link', { name: 'รายงาน', exact: true }).first().click();
  const projectRow = page.locator('.executive-project-table tbody tr').filter({ hasText: 'แดชบอร์ดสถานะสายการผลิต' });
  await expect(projectRow).toContainText('รอตรวจ');
});

test('Executive data: Owner ใส่งบและยอดจ่ายเดือนนี้ แล้วกล่องงบกับกราฟหน้าหลักมีข้อมูล', async ({ page }) => {
  await openWorkspaceProject(page, 1);
  await switchUser(page, 'emp-008');
  await page.getByRole('button', { name: /แก้ไขโปรเจกต์/ }).first().click();
  const dialog = page.getByRole('dialog').last();
  await dialog.getByLabel(/งบประมาณ \(บาท\)/).fill('100000');
  await dialog.getByRole('button', { name: 'บันทึก' }).click();
  await expect(page).toHaveURL(/\/projects\/1$/);

  const budget = page.locator('section[aria-labelledby="project-budget-title"]');
  await expect(budget).toContainText('100,000 ฿');
  await budget.getByLabel('ยอดจ่ายเดือนนี้ (บาท)').fill('25000');
  await budget.getByRole('button', { name: 'บันทึกยอด' }).click();
  await expect(budget.getByRole('status')).toContainText('บันทึกยอดเดือน');
  await expect(budget).toContainText('25,000 ฿');
  await expect(budget).toContainText('75,000 ฿');
  await expect(budget.getByLabel('ใช้งบไป 25%')).toBeVisible();

  // สมาชิกทั่วไปเห็นตัวเลขแต่ไม่มีช่องกรอก
  await switchUser(page, 'emp-002');
  await expect(budget.getByLabel('ยอดจ่ายเดือนนี้ (บาท)')).toHaveCount(0);

  await page.locator('.project-detail-breadcrumb a').click();
  await page.getByRole('link', { name: 'รายงาน', exact: true }).first().click();
  const projectRow = page.locator('.executive-project-table tbody tr').filter({ hasText: 'แดชบอร์ดสถานะสายการผลิต' });
  await expect(projectRow).toContainText('25,000 / 100,000');
});

test('Executive data: แจ้งติดปัญหาแล้วงานขึ้นใน "รอการตัดสินใจ" ของหน้ารายงาน และแก้แล้วหายไป', async ({ page }) => {
  const title = `Blocked task ${Date.now()}`;
  const taskRow = await createWorkspaceTask(page, { projectId: 1, title });
  await taskRow.click();
  const detail = getWorkspaceTaskDetail(page);
  await detail.getByRole('button', { name: 'แจ้งติดปัญหา' }).click();
  await getWorkspaceTaskAction(page).getByLabel('ติดอะไร (ไม่บังคับ)').fill('รออะไหล่จากผู้ขาย');
  await confirmWorkspaceTaskAction(page);
  await expect(taskRow.locator('.task-blocked-badge')).toBeVisible();
  await expect(page.locator('.project-detail-header .health-badge')).toHaveAttribute('data-health', /at_risk|late/);

  await page.locator('.project-detail-breadcrumb a').click();
  await page.getByRole('link', { name: 'รายงาน', exact: true }).first().click();
  const decisions = page.getByLabel('รายการรอการตัดสินใจ');
  const item = decisions.getByRole('button', { name: new RegExp(title) });
  await expect(item).toContainText('รออะไหล่จากผู้ขาย');
  await item.click();
  await expect(page).toHaveURL(/\/projects\/1$/);
  const reopened = getWorkspaceTaskDetail(page);
  await expect(reopened.getByRole('heading', { name: title })).toBeVisible();
  await reopened.getByRole('button', { name: 'แก้ปัญหาแล้ว' }).click();
  await expect(page.locator('.project-tasks-row').filter({ hasText: title }).locator('.task-blocked-badge')).toHaveCount(0);
});

test('Executive data: ป้ายสุขภาพโปรเจกต์แสดงบนการ์ด ตาราง และหน้ารายงานเรียงจากที่ต้องดูก่อน', async ({ page }) => {
  const cards = page.locator('.project-card-item');
  for (let index = 0; index < 3; index += 1) await expect(cards.nth(index).locator('.health-badge')).toBeVisible();
  await page.getByRole('button', { name: /มุมมองตาราง/ }).click();
  await expect(page.locator('.tracking-table th, table th').filter({ hasText: 'สุขภาพ' }).first()).toBeVisible();
  await expect(page.locator('tbody tr .health-badge').first()).toBeVisible();

  await page.getByRole('link', { name: 'รายงาน', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'ภาพรวมผู้บริหาร' })).toBeVisible();
  const levels = await page.locator('.executive-project-table tbody .health-badge').evaluateAll((badges) => badges.map((badge) => badge.dataset.health));
  const order = { late: 0, at_risk: 1, on_track: 2, done: 3 };
  expect(levels.length).toBeGreaterThan(0);
  expect([...levels].sort((a, b) => order[a] - order[b])).toEqual(levels);
});


// ─────────────────────────────────────────────────────────────────────────────
// ความลื่น: navbar ไม่หาย · เปลี่ยนผู้ใช้อยู่หน้าเดิม · แผงงานเดียว · แจ้งเตือนเปิดงาน
// ─────────────────────────────────────────────────────────────────────────────

test('Smooth: navbar และ header อยู่ในหน้าโปรเจกต์ด้วย และยังเห็นหลังเลื่อนลงบนมือถือ', async ({ page }) => {
  await openWorkspaceProject(page, 1);
  await expect(page.locator('.app-sidebar')).toBeVisible();
  await expect(page.locator('.app-header')).toBeVisible();
  await expect(page.getByLabel('เลือกผู้ใช้งานจำลอง')).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 800 });
  await page.mouse.wheel(0, 2000);
  const toggle = page.getByRole('button', { name: 'เปิดเมนู' });
  await expect(toggle).toBeInViewport();
  await toggle.click();
  await page.getByRole('link', { name: 'ตารางงาน', exact: true }).click();
  await expect(page).toHaveURL(/\/tasks$/);
  await expect(page.getByRole('button', { name: 'เปิดเมนู' })).toHaveAttribute('aria-expanded', 'false');
  // ออกจากระบบบนมือถือได้ (เดิมเมนูผู้ใช้ถูกซ่อน)
  await page.getByRole('button', { name: 'เปิดเมนู' }).click();
  await page.locator('.sidebar-profile-btn').click();
  await expect(page.getByRole('button', { name: 'ออกจากระบบ' })).toBeVisible();
});

test('Smooth: ออกจากระบบในหน้าโปรเจกต์แล้ว login คนใหม่ ยังอยู่หน้าเดิมพร้อมสิทธิ์ของคนใหม่', async ({ page }) => {
  await openWorkspaceProject(page, 1);
  await switchUser(page, 'emp-008');
  await expect(page).toHaveURL(/\/projects\/1$/);
  await expect(page.locator('.project-workspace-actor-role')).toContainText('Project Owner');
  await expect(page.getByRole('button', { name: /แก้ไขโปรเจกต์/ }).first()).toBeVisible();
  await switchUser(page, 'emp-003');
  await expect(page).toHaveURL(/\/projects\/1$/);
  await expect(page.locator('.project-workspace-actor-role')).not.toContainText('Project Owner');
});

test('Smooth: คลิกงานแล้วแผงเดียวมีครบ ไม่มีปุ่ม "เปิดหน้าทำงาน" และแก้ไขงานแล้วแผงยังเปิดอยู่', async ({ page }) => {
  const title = `Single panel ${Date.now()}`;
  const taskRow = await createWorkspaceTask(page, { projectId: 1, title });
  await taskRow.click();
  const detail = getWorkspaceTaskDetail(page);
  await expect(detail.getByRole('button', { name: 'เปิดหน้าทำงาน' })).toHaveCount(0);
  for (const heading of ['เช็กลิสต์', 'ความคิดเห็น', 'ระยะเวลาแต่ละสถานะ', 'ประวัติของงานนี้']) {
    await expect(detail.getByRole('heading', { name: new RegExp(heading) })).toBeVisible();
  }
  await detail.getByRole('button', { name: 'แก้ไขงาน' }).click();
  const editDialog = page.getByRole('dialog').last();
  await editDialog.locator('#workspace-task-title').fill(`${title} edited`);
  await editDialog.getByRole('button', { name: 'บันทึกงาน' }).click();
  await expect(editDialog).toHaveCount(0);
  await expect(getWorkspaceTaskDetail(page).getByRole('heading', { name: `${title} edited` })).toBeVisible();
});

test('Smooth: ส่งตรวจแล้วผู้ตรวจได้แจ้งเตือน กดแล้วเปิดงานนั้น และอนุมัติแล้วผู้รับผิดชอบได้แจ้งเตือน', async ({ page }) => {
  const title = `Notify review ${Date.now()}`;
  const taskRow = await createWorkspaceTask(page, { projectId: 1, title });
  await taskRow.click();
  const detail = getWorkspaceTaskDetail(page);
  await detail.getByRole('button', { name: 'เริ่มงาน' }).click();
  await detail.getByRole('button', { name: 'ส่งตรวจ' }).click();

  await switchUser(page, 'emp-009');
  await page.locator('#dropdown-notifications').click();
  const item = page.locator('.notification-item').filter({ hasText: 'มีงานรอคุณตรวจ' }).filter({ hasText: title });
  await expect(item).toBeVisible();
  await page.locator('.project-detail-breadcrumb a').click();
  await page.locator('#dropdown-notifications').click();
  await page.locator('.notification-item').filter({ hasText: title }).first().click();
  await expect(page).toHaveURL(/\/projects\/1$/);
  const reopened = getWorkspaceTaskDetail(page);
  await expect(reopened.getByRole('heading', { name: title })).toBeVisible();
  await reopened.getByRole('button', { name: 'อนุมัติ' }).click();
  await confirmWorkspaceTaskAction(page);

  await switchUser(page, 'emp-008');
  await page.locator('#dropdown-notifications').click();
  await expect(page.locator('.notification-item').filter({ hasText: 'งานของคุณผ่านการตรวจแล้ว' }).filter({ hasText: title })).toBeVisible();
});

test('Self review: เลือก "ตรวจเอง" แล้วกด "ทำเสร็จ" จบงานได้เลย ไม่ผ่านรอตรวจ · ฟอร์มไม่มีช่องชั่วโมง', async ({ page }) => {
  const title = `Self review ${Date.now()}`;
  await openWorkspaceProject(page, 1);
  await switchUser(page, 'emp-008');
  await page.getByRole('tab', { name: /^งาน/ }).click();
  await page.getByRole('button', { name: 'เพิ่มงาน', exact: true }).click();
  const dialog = page.getByRole('dialog').last();
  await openMoreTaskOptions(dialog);
  await expect(dialog.locator('#workspace-task-hours')).toHaveCount(0);
  // ขนาดงาน: ค่าเริ่มต้น "กลาง" ไม่ต้องกด
  await expect(dialog.getByRole('group', { name: 'ขนาดงาน' }).getByRole('button', { name: /^กลาง/ })).toHaveAttribute('aria-pressed', 'true');
  await dialog.locator('#workspace-task-title').fill(title);
  await dialog.locator('#workspace-task-assignee').selectOption('emp-008');
  await dialog.locator('#workspace-task-reviewer').selectOption({ label: 'ตรวจเอง (ผู้รับผิดชอบ)' });
  await expect(dialog.getByText('งานนี้ตรวจเอง')).toBeVisible();
  await dialog.getByRole('button', { name: 'สร้างงาน' }).click();

  const taskRow = page.locator('.project-tasks-row').filter({ hasText: title });
  await expect(taskRow.locator('.task-size-badge')).toHaveText('กลาง');
  await taskRow.click();
  const detail = getWorkspaceTaskDetail(page);
  await expect(detail.locator('.workspace-task-detail-meta')).toContainText('ตรวจเอง');
  await detail.getByRole('button', { name: 'เริ่มงาน' }).click();
  await expect(detail.getByRole('button', { name: 'ส่งตรวจ' })).toHaveCount(0);
  await detail.getByRole('button', { name: 'ทำเสร็จ' }).click();
  await confirmWorkspaceTaskAction(page);
  await expect(detail.locator('.workspace-status-badge')).toHaveText('เสร็จแล้ว');
  // ไม่เคยผ่าน "รอตรวจ"
  await expect(detail.locator('.workspace-task-durations')).toContainText('รอตรวจ');
  await expect(detail.locator('.workspace-task-durations div').filter({ hasText: 'รอตรวจ' })).toContainText('ไม่ถึง 1 ชม.');
});

