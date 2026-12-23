// Verifies the real Admin page route renders Central Telegram test actions with authenticated data.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CentralTelegramBotSettings from './CentralTelegramBotSettings';
import RequireAdmin from './RequireAdmin';
import { api } from '../../utils/api';
import { useLoginSession } from '../../utils/session';
import { getCentralBotStatus } from '../../services/centralTelegramBotService';
import { listCentralDestinations, listCentralDeliveries, listCentralRoutes, sendCentralTestMessage } from '../../services/centralTelegramRoutingService';

jest.mock('../../utils/api', () => ({ api: { get: jest.fn() } }));
jest.mock('../../utils/session', () => ({ useLoginSession: jest.fn() }));
jest.mock('react-router-dom', () => ({ Link: ({ children }) => children }));
jest.mock('../../services/centralTelegramBotService', () => ({
  connectCentralBot: jest.fn(), disconnectCentralBot: jest.fn(), getCentralBotStatus: jest.fn(), replaceCentralBot: jest.fn(),
}));
jest.mock('../../services/centralTelegramRoutingService', () => ({
  createCentralDestination: jest.fn(), disableCentralDestination: jest.fn(), discoverCentralDestinations: jest.fn(),
  listCentralDeliveries: jest.fn(), listCentralDestinations: jest.fn(), listCentralRoutes: jest.fn(),
  saveCentralRoute: jest.fn(), updateCentralDestination: jest.fn(), sendCentralTestMessage: jest.fn(),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root;
let container;

beforeEach(() => {
  jest.clearAllMocks();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  useLoginSession.mockReturnValue({ token: 'session-token', employeeId: 'admin-1' });
  api.get.mockResolvedValue({ user: { userid: 'admin-1', role: 'ADMIN' } });
  getCentralBotStatus.mockResolvedValue({ configured: true, status: 'connected', botUsername: 'MECHAAlertBot' });
  listCentralDestinations.mockResolvedValue({ items: [{ id: 42, displayName: 'งานด่วน', chatId: '-10042', messageThreadId: '7', isEnabled: 1 }] });
  listCentralRoutes.mockResolvedValue({ items: [] });
  listCentralDeliveries.mockResolvedValue({ items: [], total: 0, limit: 25, offset: 0 });
});

afterEach(() => { act(() => root.unmount()); container.remove(); });

async function flush() { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); }

test('renders and uses the test action on the guarded Central Telegram Admin page', async () => {
  act(() => root.render(<RequireAdmin><CentralTelegramBotSettings /></RequireAdmin>));
  await flush();
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent.includes('ส่งข้อความทดสอบจริง'));
  expect(button).toBeTruthy();
  expect(button.disabled).toBe(false);
  expect(container.textContent).toContain('ส่งข้อความจริงผ่าน Telegram');
  sendCentralTestMessage.mockResolvedValue({ sent: true, messageId: 'test-telegram-42' });
  await act(async () => { button.click(); await Promise.resolve(); await Promise.resolve(); });
  expect(sendCentralTestMessage).toHaveBeenCalledWith(42);
  expect(container.textContent).toContain('test-telegram-42');
});

test('does not render Central test actions for a non-Admin session', async () => {
  api.get.mockResolvedValue({ user: { userid: 'admin-1', role: 'USER' } });
  act(() => root.render(<RequireAdmin><CentralTelegramBotSettings /></RequireAdmin>));
  await flush();
  expect(container.textContent).toContain('หน้านี้สำหรับผู้ดูแลระบบ');
  expect(container.textContent).not.toContain('ส่งข้อความทดสอบจริง');
  expect(getCentralBotStatus).not.toHaveBeenCalled();
});
