// Covers topic destination discovery, route controls and history states using mocked backend API calls.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CentralTelegramRoutingPanel from './CentralTelegramRoutingPanel';
import * as routingApi from '../../services/centralTelegramRoutingService';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
jest.mock('../../services/centralTelegramRoutingService', () => ({
  createCentralDestination: jest.fn(), disableCentralDestination: jest.fn(), discoverCentralDestinations: jest.fn(),
  listCentralDeliveries: jest.fn(), listCentralDestinations: jest.fn(), listCentralRoutes: jest.fn(), saveCentralRoute: jest.fn(),
}));
let root; let container;
beforeEach(() => {
  jest.clearAllMocks(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  routingApi.listCentralDestinations.mockResolvedValue({ items: [{ id: 7, displayName: 'งานทั่วไป', chatId: '-100100000001', messageThreadId: '21', isEnabled: 1 }] });
  routingApi.listCentralRoutes.mockResolvedValue({ items: [{ eventType: 'TASK_ASSIGNED', destinationIds: [7] }] });
  routingApi.listCentralDeliveries.mockResolvedValue({ items: [], total: 0, limit: 25, offset: 0 });
});
afterEach(() => { act(() => root.unmount()); container.remove(); });
async function flush() { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); }

test('shows destinations, existing route choices, delivery empty state and refresh action', async () => {
  act(() => root.render(<CentralTelegramRoutingPanel />)); await flush();
  expect(container.textContent).toContain('งานทั่วไป');
  const checkbox = container.querySelector('input[type="checkbox"]'); expect(checkbox.checked).toBe(true);
  expect(container.textContent).toContain('ยังไม่มีรายการส่ง');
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
