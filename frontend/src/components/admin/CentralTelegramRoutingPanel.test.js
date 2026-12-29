// Covers topic destination discovery, route controls and history states using mocked backend API calls.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CentralTelegramRoutingPanel from './CentralTelegramRoutingPanel';
import * as routingApi from '../../services/centralTelegramRoutingService';

window.IS_REACT_ACT_ENVIRONMENT = true;
jest.mock('../../services/centralTelegramRoutingService', () => ({
  createCentralDestination: jest.fn(), disableCentralDestination: jest.fn(), discoverCentralDestinations: jest.fn(),
  listCentralDeliveries: jest.fn(), listCentralDestinations: jest.fn(), listCentralRoutes: jest.fn(), saveCentralRoute: jest.fn(), sendCentralTestMessage: jest.fn(),
  listAmbiguousCentralDeliveries: jest.fn(), getCentralDeliveryReconciliation: jest.fn(), reconcileCentralDelivery: jest.fn(),
}));
let root; let container;
beforeEach(() => {
  jest.clearAllMocks(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  routingApi.listCentralDestinations.mockResolvedValue({ items: [{ id: 7, displayName: 'งานทั่วไป', chatId: '-100100000001', messageThreadId: '21', isEnabled: 1 }] });
  routingApi.listCentralRoutes.mockResolvedValue({ items: [{ eventType: 'TASK_ASSIGNED', destinationIds: [7] }] });
  routingApi.listCentralDeliveries.mockResolvedValue({ items: [], total: 0, limit: 25, offset: 0 });
  routingApi.listAmbiguousCentralDeliveries.mockResolvedValue({ items: [], total: 0, limit: 25, offset: 0 });
});
afterEach(() => { act(() => root.unmount()); container.remove(); });
async function openTab(index) { await act(async () => { container.querySelectorAll('[role="tab"]')[index].click(); }); }
async function flush() { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); }

test('shows destinations, existing route choices, delivery empty state and refresh action', async () => {
  act(() => root.render(<CentralTelegramRoutingPanel />)); await flush();
  expect(container.textContent).toContain('งานทั่วไป');
  await openTab(1);
  const checkbox = container.querySelector('input[type="checkbox"]'); expect(checkbox.checked).toBe(true);
  await openTab(2);
  expect(container.textContent).toContain('ยังไม่มีรายการส่ง');
  await openTab(0);
  expect(container.textContent).toContain('ค้นหากลุ่ม/Topic');
});

test('uses discovered topic metadata and reports destination creation errors', async () => {
  routingApi.discoverCentralDestinations.mockResolvedValue({ items: [{ chatId: '-100100000002', chatTitle: 'Ops', messageThreadId: '8', topicName: 'Alerts' }], note: 'ล่าสุดเท่านั้น' });
  act(() => root.render(<CentralTelegramRoutingPanel />)); await flush();
  const discover = [...container.querySelectorAll('button')].find((button) => button.textContent.includes('ค้นหากลุ่ม/Topic'));
  await act(async () => { discover.click(); await Promise.resolve(); await Promise.resolve(); }); await flush();
  expect(container.textContent).toContain('Alerts'); expect(container.textContent).toContain('ล่าสุดเท่านั้น');
  routingApi.createCentralDestination.mockRejectedValueOnce(new Error('Chat ID ไม่ถูกต้อง'));
  const inputs = container.querySelectorAll('input');
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  await act(async () => {
    set.call(inputs[0], 'Alerts'); inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
    set.call(inputs[1], '-100100000002'); inputs[1].dispatchEvent(new Event('input', { bubbles: true }));
    set.call(inputs[2], '8'); inputs[2].dispatchEvent(new Event('input', { bubbles: true }));
  });
  const add = [...container.querySelectorAll('button')].find((button) => button.textContent === 'เพิ่ม');
  await act(async () => { add.click(); await Promise.resolve(); await Promise.resolve(); }); await flush();
  expect(container.textContent).toContain('Chat ID ไม่ถูกต้อง');
});


test('sends a real test message with loading protection and reports Telegram confirmation', async () => {
  let resolveSend;
  routingApi.sendCentralTestMessage.mockReturnValue(new Promise((resolve) => { resolveSend = resolve; }));
  act(() => root.render(<CentralTelegramRoutingPanel />)); await flush();
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent.includes('ส่งข้อความทดสอบจริง'));
  expect(button).toBeTruthy();
  await act(async () => { button.click(); button.click(); });
  expect(button.disabled).toBe(true);
  expect(routingApi.sendCentralTestMessage).toHaveBeenCalledTimes(1);
  await act(async () => { resolveSend({ sent: true, messageId: '710' }); await Promise.resolve(); });
  expect(container.textContent).toContain('Telegram ยืนยันการส่งแล้ว');
  expect(container.textContent).toContain('710');
});

test('shows useful failure feedback for a rejected real test send', async () => {
  routingApi.sendCentralTestMessage.mockRejectedValue(new Error('Telegram ปฏิเสธ Topic ID'));
  act(() => root.render(<CentralTelegramRoutingPanel />)); await flush();
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent.includes('ส่งข้อความทดสอบจริง'));
  await act(async () => { button.click(); await Promise.resolve(); }); await flush();
  expect(container.textContent).toContain('Telegram ปฏิเสธ Topic ID');
  expect(button.disabled).toBe(false);
});

test('keeps enabled destination test actions visible when route or history loading fails', async () => {
  routingApi.listCentralDestinations.mockResolvedValue({ items: [{ id: 23, displayName: 'งานด่วน', chatId: '-10023', messageThreadId: '4', isEnabled: 1 }] });
  routingApi.listCentralRoutes.mockRejectedValue(new Error('โหลดเส้นทางไม่สำเร็จ'));
  routingApi.listCentralDeliveries.mockRejectedValue(new Error('โหลดประวัติไม่สำเร็จ'));
  act(() => root.render(<CentralTelegramRoutingPanel />)); await flush();
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent.includes('ส่งข้อความทดสอบจริง'));
  expect(button).toBeTruthy();
  expect(button.disabled).toBe(false);
  expect(container.textContent).toContain('โหลดเส้นทางไม่สำเร็จ');
});

test('explains that an enabled destination is required before a real test send', async () => {
  routingApi.listCentralDestinations.mockResolvedValue({ items: [] });
  act(() => root.render(<CentralTelegramRoutingPanel />)); await flush();
  expect(container.textContent).toContain('ยังไม่มี Topic ที่เปิดใช้งานสำหรับส่งข้อความทดสอบจริง');
  expect(container.textContent).toContain('กรุณาเพิ่มหรือเปิดใช้งาน Topic ก่อน');
  expect(container.querySelectorAll('button').length).toBeGreaterThan(0);
});

test('explains disabled destinations and keeps their test action unavailable', async () => {
  routingApi.listCentralDestinations.mockResolvedValue({ items: [{ id: 24, displayName: 'ปิดไว้', chatId: '-10024', messageThreadId: '8', isEnabled: 0 }] });
  act(() => root.render(<CentralTelegramRoutingPanel />)); await flush();
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent.includes('ส่งข้อความทดสอบจริง'));
  expect(container.textContent).toContain('ยังไม่มี Topic ที่เปิดใช้งานสำหรับส่งข้อความทดสอบจริง');
  expect(button).toBeTruthy();
  expect(button.disabled).toBe(true);
});


test('renders localized event category, producer availability, and explicit route gaps', async () => {
  routingApi.listCentralRoutes.mockResolvedValue({ items: [
    { eventType: 'PROJECT_CREATED', category: 'PROJECT', categoryLabel: 'โปรเจกต์', label: 'สร้างโปรเจกต์', description: 'เมื่อผู้ดูแลสร้างโปรเจกต์', producerStatus: 'implemented', enabled: false, destinationIds: [] },
    { eventType: 'TASK_REASSIGNED', category: 'TASK_ASSIGNMENT', categoryLabel: 'มอบหมายงาน', label: 'มอบหมายงานใหม่', description: 'ยังไม่มี API เปลี่ยนผู้รับผิดชอบ', producerStatus: 'no_producer', enabled: false, destinationIds: [] },
  ] });
  act(() => root.render(<CentralTelegramRoutingPanel />)); await flush();
  await openTab(1);
  expect(container.textContent).toContain('โปรเจกต์');
  expect(container.textContent).toContain('สร้างโปรเจกต์');
  expect(container.textContent).toContain('เมื่อผู้ดูแลสร้างโปรเจกต์');
  expect(container.textContent).toContain('TASK_REASSIGNED');
  expect(container.textContent).toContain('ยังไม่มี API เปลี่ยนผู้รับผิดชอบ');
  expect(container.textContent).toContain('ยังไม่ได้กำหนดปลายทางสำหรับเหตุการณ์นี้');
  expect(container.textContent).toContain('-100100000001');
  expect(container.textContent).toContain('Thread 21');
});


test('lists and inspects sanitized ambiguous deliveries with attempt and audit history', async () => {
  routingApi.listAmbiguousCentralDeliveries.mockResolvedValue({ items: [{ id: 12, eventId: 'evt-12', eventType: 'TASK_APPROVED', destinationName: 'MECHA', chatId: '-10012', messageThreadId: 24, status: 'ambiguous', attemptCount: 2, lastErrorCategory: 'AMBIGUOUS_TIMEOUT', payload: 'SECRET_PAYLOAD', token: 'SECRET_TOKEN' }], total: 1, limit: 25, offset: 0 });
  routingApi.getCentralDeliveryReconciliation.mockResolvedValue({
    delivery: { id: 12, eventId: 'evt-12', eventType: 'TASK_APPROVED', destinationName: 'MECHA', chatId: '-10012', messageThreadId: 24, status: 'ambiguous', lastErrorCategory: 'AMBIGUOUS_TIMEOUT' },
    attempts: [{ id: 55, attemptNumber: 1, outcome: 'ambiguous', httpStatus: 502, telegramErrorCode: 'AMBIGUOUS_TIMEOUT' }],
    reconciliation: [{ id: 4, attemptId: 55, adminUserId: 'admin-1', decisionType: 'delivery_not_found', reason: 'ตรวจแล้ว', resultingState: 'ambiguous', decisionAt: '2026-12-18' }],
  });
  act(() => root.render(<CentralTelegramRoutingPanel />)); await flush();
  await act(async () => { [...container.querySelectorAll('[role="tab"]')][3].click(); await Promise.resolve(); }); await flush();
  expect(container.textContent).toContain('รายการกำกวม'); expect(container.textContent).toContain('AMBIGUOUS_TIMEOUT');
  expect(container.textContent).not.toContain('SECRET_PAYLOAD'); expect(container.textContent).not.toContain('SECRET_TOKEN');
  const inspect = [...container.querySelectorAll('button')].find((button) => button.textContent.includes('ตรวจสอบ'));
  await act(async () => { inspect.click(); await Promise.resolve(); }); await flush();
  expect(container.textContent).toContain('Attempt'); expect(container.textContent).toContain('delivery_not_found');
  expect(container.textContent).toContain('Telegram อาจรับข้อความแล้ว');
});

test('manual retry needs both acknowledgements and repeated clicks submit once', async () => {
  routingApi.listAmbiguousCentralDeliveries.mockResolvedValue({ items: [{ id: 12, eventType: 'TASK_ASSIGNED', destinationName: 'Ops', chatId: '-10012', messageThreadId: 2, status: 'ambiguous', attemptCount: 1 }], total: 1, limit: 25, offset: 0 });
  routingApi.getCentralDeliveryReconciliation.mockResolvedValue({ delivery: { id: 12, status: 'ambiguous' }, attempts: [{ id: 55, attemptNumber: 1, outcome: 'ambiguous' }], reconciliation: [] });
  let resolveDecision;
  routingApi.reconcileCentralDelivery.mockReturnValue(new Promise((resolve) => { resolveDecision = resolve; }));
  act(() => root.render(<CentralTelegramRoutingPanel />)); await flush();
  await act(async () => { [...container.querySelectorAll('[role="tab"]')][3].click(); await Promise.resolve(); }); await flush();
  await act(async () => { [...container.querySelectorAll('button')].find((button) => button.textContent.includes('ตรวจสอบ')).click(); await Promise.resolve(); }); await flush();
  const selects = container.querySelectorAll('select');
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  await act(async () => { valueSetter.call(selects[0], 'manual_retry_authorized'); selects[0].dispatchEvent(new Event('change', { bubbles: true })); }); await flush();
  const reason = container.querySelector('textarea'); const inputSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  await act(async () => { inputSetter.call(reason, 'Reviewed duplicate risk'); reason.dispatchEvent(new Event('input', { bubbles: true })); reason.dispatchEvent(new Event('change', { bubbles: true })); });
  const submit = [...container.querySelectorAll('button')].find((button) => button.textContent.includes('บันทึกคำตัดสิน'));
  expect(submit.disabled).toBe(true);
  const checks = container.querySelectorAll('input[type="checkbox"]');
  await act(async () => { checks[0].click(); checks[0].dispatchEvent(new Event('change', { bubbles: true })); checks[1].click(); checks[1].dispatchEvent(new Event('change', { bubbles: true })); }); await flush();
  expect(submit.disabled).toBe(false);
  await act(async () => { submit.click(); submit.click(); });
  expect(routingApi.reconcileCentralDelivery).toHaveBeenCalledTimes(1);
  expect(submit.disabled).toBe(true);
  await act(async () => { resolveDecision({ resultingState: 'retry_authorized' }); await Promise.resolve(); }); await flush();
  expect(routingApi.reconcileCentralDelivery).toHaveBeenCalledTimes(1);
});

test('uncertain manual retry response refreshes state and never resubmits', async () => {
  routingApi.listAmbiguousCentralDeliveries.mockResolvedValue({ items: [{ id: 12, eventType: 'TASK_ASSIGNED', destinationName: 'Ops', chatId: '-10012', messageThreadId: 2, status: 'ambiguous', attemptCount: 1 }], total: 1, limit: 25, offset: 0 });
  routingApi.getCentralDeliveryReconciliation.mockResolvedValue({ delivery: { id: 12, status: 'ambiguous' }, attempts: [{ id: 55, attemptNumber: 1, outcome: 'ambiguous' }], reconciliation: [] });
  routingApi.reconcileCentralDelivery.mockRejectedValue(new Error('uncertain network result'));
  act(() => root.render(<CentralTelegramRoutingPanel />)); await flush();
  await act(async () => { [...container.querySelectorAll('[role="tab"]')][3].click(); await Promise.resolve(); }); await flush();
  await act(async () => { [...container.querySelectorAll('button')].find((button) => button.textContent.includes('ตรวจสอบ')).click(); await Promise.resolve(); }); await flush();
  const select = container.querySelector('select'); const selectSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  await act(async () => { selectSetter.call(select, 'confirmed_delivered'); select.dispatchEvent(new Event('change', { bubbles: true })); });
  const reason = container.querySelector('textarea'); const reasonSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  await act(async () => { reasonSetter.call(reason, 'Found in topic'); reason.dispatchEvent(new Event('input', { bubbles: true })); container.querySelector('input[type="checkbox"]').click(); });
  const submit = [...container.querySelectorAll('button')].find((button) => button.textContent.includes('บันทึกคำตัดสิน'));
  await act(async () => { submit.click(); await Promise.resolve(); await Promise.resolve(); }); await flush();
  expect(routingApi.reconcileCentralDelivery).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain('ผลคำขอยังยืนยันไม่ได้');
  expect(routingApi.getCentralDeliveryReconciliation).toHaveBeenCalledTimes(2);
});

test('ignores a stale detail response after another delivery is selected', async () => {
  routingApi.listAmbiguousCentralDeliveries.mockResolvedValue({ items: [
    { id: 12, eventType: 'TASK_ASSIGNED', destinationName: 'Old topic', chatId: '-10012', messageThreadId: 2, status: 'ambiguous', attemptCount: 1 },
    { id: 13, eventType: 'TASK_APPROVED', destinationName: 'Current topic', chatId: '-10013', messageThreadId: 24, status: 'ambiguous', attemptCount: 1 },
  ], total: 2, limit: 25, offset: 0 });
  let resolveOld; let resolveCurrent;
  routingApi.getCentralDeliveryReconciliation
    .mockReturnValueOnce(new Promise((resolve) => { resolveOld = resolve; }))
    .mockReturnValueOnce(new Promise((resolve) => { resolveCurrent = resolve; }));
  act(() => root.render(<CentralTelegramRoutingPanel />)); await flush();
  await act(async () => { [...container.querySelectorAll('[role="tab"]')][3].click(); await Promise.resolve(); }); await flush();
  const inspectButtons = [...container.querySelectorAll('button')].filter((button) => button.textContent.includes('ตรวจสอบ'));
  await act(async () => { inspectButtons[0].click(); inspectButtons[1].click(); });
  await act(async () => { resolveCurrent({ delivery: { id: 13, eventId: 'event-current', eventType: 'TASK_APPROVED', destinationName: 'Current topic', chatId: '-10013', messageThreadId: 24, status: 'ambiguous' }, attempts: [], reconciliation: [] }); await Promise.resolve(); });
  await act(async () => { resolveOld({ delivery: { id: 12, eventId: 'event-old', eventType: 'TASK_ASSIGNED', destinationName: 'Old topic', chatId: '-10012', messageThreadId: 2, status: 'ambiguous' }, attempts: [], reconciliation: [] }); await Promise.resolve(); });
  expect(container.textContent).toContain('event-current');
  expect(container.textContent).not.toContain('event-old');
});
