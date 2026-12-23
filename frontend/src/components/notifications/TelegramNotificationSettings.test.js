// frontend/src/components/notifications/TelegramNotificationSettings.test.js — Verifies real Telegram API integration states.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import TelegramNotificationSettings from './TelegramNotificationSettings';
import * as telegramApi from '../../services/telegram/telegramApiService';
import { useLoginSession } from '../../utils/session';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('react-router-dom', () => ({ Link: ({ children, ...props }) => <a {...props}>{children}</a> }));
jest.mock('../../utils/session', () => ({ useLoginSession: jest.fn() }));
jest.mock('../../services/telegram/telegramApiService', () => ({
  getBot: jest.fn(), registerBot: jest.fn(), revokeBot: jest.fn(),
  getLinkStatus: jest.fn(), startLinking: jest.fn(), disconnectLink: jest.fn(),
  getPreferences: jest.fn(), updatePreferences: jest.fn(), getDeliveryHistory: jest.fn(), sendTestMessage: jest.fn(),
}));

const bot = { configured: true, botId: '123', botUsername: 'test_bot', status: 'active' };
const disconnected = { configured: true, status: 'not_connected', linked: false };
const preferences = { TASK_ASSIGNED: true, TASK_SUBMITTED_FOR_REVIEW: true, TASK_APPROVED: true, TASK_REVISION_REQUESTED: true, TASK_REASSIGNED: true };
const historyItem = { id: 7, eventType: 'TASK_ASSIGNED', status: 'succeeded', createdAt: '2025-01-01T00:00:00Z' };
let roots = [];

function mount() {
  const container = document.createElement('div'); document.body.appendChild(container);
  const root = createRoot(container); roots.push({ root, container });
  act(() => root.render(<TelegramNotificationSettings />));
  return container;
}
async function flush() { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); }
function setInput(input, value) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  act(() => { setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
}
function clickByText(container, text) {
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent.includes(text));
  if (!button) throw new Error(`button not found: ${text}`);
  act(() => button.click());
  return button;
}

beforeEach(() => {
  jest.clearAllMocks();
  useLoginSession.mockReturnValue({ token: 'jwt', employeeId: 'employee-1', role: 'USER' });
  telegramApi.getBot.mockResolvedValue(bot);
  telegramApi.getLinkStatus.mockResolvedValue(disconnected);
  telegramApi.getPreferences.mockResolvedValue(preferences);
  telegramApi.getDeliveryHistory.mockResolvedValue([historyItem]);
  telegramApi.registerBot.mockResolvedValue(bot);
  telegramApi.startLinking.mockResolvedValue({ deepLinkUrl: 'https://t.me/test_bot?start=private-link-token' });
  telegramApi.updatePreferences.mockResolvedValue({ ...preferences, TASK_ASSIGNED: false });
  telegramApi.disconnectLink.mockResolvedValue({ disconnected: true, status: 'disconnected' });
  telegramApi.revokeBot.mockResolvedValue({ revoked: true });
});
afterEach(() => roots.splice(0).forEach(({ root, container }) => { act(() => root.unmount()); container.remove(); }));

test('loads backend metadata, preferences, and delivery history including empty state', async () => {
  const container = mount(); await flush();
  expect(telegramApi.getBot).toHaveBeenCalled();
  expect(telegramApi.getLinkStatus).toHaveBeenCalled();
  expect(telegramApi.getPreferences).toHaveBeenCalled();
  expect(telegramApi.getDeliveryHistory).toHaveBeenCalled();
  expect(container.textContent).toContain('@test_bot');
  expect(container.textContent).toContain('สำเร็จ');

  telegramApi.getDeliveryHistory.mockResolvedValue([]);
  const emptyContainer = mount(); await flush();
  expect(emptyContainer.textContent).toContain('ยังไม่มีประวัติการแจ้งเตือน');
});

test('registers and replaces a Bot through the API and clears the token input immediately', async () => {
  let completeRequest;
  telegramApi.registerBot.mockImplementation(() => new Promise((resolve) => { completeRequest = resolve; }));
  const container = mount(); await flush();
  const input = container.querySelector('#telegram-bot-token');
  setInput(input, 'a-fake-token-value');
  clickByText(container, 'เปลี่ยน Bot');
  expect(input.value).toBe('');
  expect(telegramApi.registerBot).toHaveBeenCalledWith('a-fake-token-value', true);
  await act(async () => { completeRequest(bot); await Promise.resolve(); });
  await flush();
});

test('does not generate a link during page load and offers explicit generation for the active Bot', async () => {
  const responseExpiry = new Date(Date.now() + 600000).toISOString();
  const databaseExpiry = new Date(Math.floor(Date.parse(responseExpiry) / 1000) * 1000).toISOString();
  telegramApi.getLinkStatus.mockResolvedValueOnce(disconnected)
    .mockResolvedValue({ ...disconnected, status: 'pending', linked: false, linkExpiresAt: databaseExpiry });
  telegramApi.startLinking.mockResolvedValue({ deepLinkUrl: 'https://t.me/test_bot?start=private-link-token', expiresAt: responseExpiry });
  const container = mount(); await flush();
  expect(telegramApi.startLinking).not.toHaveBeenCalled();
  clickByText(container, 'สร้างลิงก์ Telegram'); await flush();
  expect(telegramApi.startLinking).toHaveBeenCalledTimes(1);
  const link = container.querySelector('a[href="https://t.me/test_bot?start=private-link-token"]');
  expect(link).not.toBeNull();
  expect(link.target).toBe('_blank');
  expect(link.rel).toContain('noopener');
  expect(container.textContent).not.toContain('สร้างลิงก์เชื่อมต่อ');
  expect(container.textContent).not.toContain('ตัดการเชื่อมต่อบัญชี Telegram');
  expect(container.textContent).not.toContain('รีเฟรชสถานะ');
  expect([...container.querySelectorAll('.card')].some((card) => card.textContent.includes('การเชื่อมต่อบัญชี Telegram'))).toBe(false);
});

test('keeps the actual authenticated Bot deep link visible when database expiry drops milliseconds', async () => {
  const responseExpiry = new Date(Date.now() + 600900).toISOString();
  const databaseExpiry = new Date(Math.floor(Date.parse(responseExpiry) / 1000) * 1000).toISOString();
  telegramApi.getLinkStatus.mockResolvedValueOnce(disconnected)
    .mockResolvedValue({ ...disconnected, status: 'pending', linked: false, linkExpiresAt: databaseExpiry });
  telegramApi.startLinking.mockResolvedValue({
    deepLinkUrl: 'https://t.me/test_bot?start=one_time_link_payload_123456789',
    expiresAt: responseExpiry,
  });
  const container = mount(); await flush();
  clickByText(container, 'สร้างลิงก์ Telegram'); await flush();
  const link = container.querySelector('a[href="https://t.me/test_bot?start=one_time_link_payload_123456789"]');
  expect(link).toBeTruthy();
  expect(link.target).toBe('_blank');
  expect(link.rel).toContain('noopener');
  expect(container.textContent).toContain('เปิด Telegram และกด Start');
  expect(container.textContent).toContain('สร้างลิงก์ใหม่แล้ว');
});

test('rejects a Telegram URL that belongs to a different Bot', async () => {
  const expiresAt = new Date(Date.now() + 600000).toISOString();
  telegramApi.getLinkStatus.mockResolvedValue({ ...disconnected, status: 'expired', linked: false });
  telegramApi.startLinking.mockResolvedValue({ deepLinkUrl: 'https://t.me/other_bot?start=another_bot_payload_123456789', expiresAt });
  const container = mount(); await flush();
  const regenerate = [...container.querySelectorAll('button')].find((item) => item.textContent.includes('สร้างลิงก์ Telegram ใหม่'));
  act(() => regenerate.click()); await flush();
  expect(container.querySelector('a[href*="start="]')).toBeNull();
  expect(container.textContent).not.toContain('สร้างลิงก์ใหม่แล้ว');
  expect(container.textContent).toContain('ไม่พบลิงก์ Telegram ที่ใช้งานได้');
});

test('does not claim a link is ready when the backend reuses a token without returning its raw URL', async () => {
  const expiresAt = new Date(Date.now() + 600000).toISOString();
  const databaseExpiry = new Date(Math.floor(Date.parse(expiresAt) / 1000) * 1000).toISOString();
  telegramApi.getLinkStatus.mockResolvedValueOnce({ ...disconnected, status: 'expired', linked: false })
    .mockResolvedValue({ ...disconnected, status: 'pending', linked: false, linkExpiresAt: databaseExpiry });
  telegramApi.startLinking.mockResolvedValue({ deepLinkUrl: null, expiresAt, reused: true });
  const container = mount(); await flush();
  const regenerate = [...container.querySelectorAll('button')].find((item) => item.textContent.includes('สร้างลิงก์ Telegram ใหม่'));
  act(() => regenerate.click()); await flush();
  expect(container.querySelector('a[href*="start="]')).toBeNull();
  expect(container.textContent).not.toContain('สร้างลิงก์ใหม่แล้ว');
  expect(container.textContent).toContain('ไม่พบลิงก์ Telegram ที่ใช้งานได้');
});

test('expired pending links require an explicit regeneration action', async () => {
  telegramApi.getLinkStatus.mockResolvedValue({ ...disconnected, status: 'expired', linked: false });
  const container = mount(); await flush();
  expect(telegramApi.startLinking).not.toHaveBeenCalled();
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent.includes('สร้างลิงก์ Telegram ใหม่'));
  expect(button).toBeTruthy();
  act(() => button.click()); await flush();
  expect(telegramApi.startLinking).toHaveBeenCalledTimes(1);
});

test('updates preferences and reports backend errors', async () => {
  const container = mount(); await flush();
  const toggle = container.querySelector('#telegram-pref-TASK_ASSIGNED');
  act(() => { toggle.click(); }); await flush();
  expect(telegramApi.updatePreferences).toHaveBeenCalledWith({ TASK_ASSIGNED: false });

  telegramApi.getBot.mockRejectedValueOnce(new Error('backend unavailable'));
  const failedContainer = mount(); await flush();
  expect(failedContainer.textContent).toContain('backend unavailable');
});

test('revoke Bot only through supported route and does not offer mock or retry controls', async () => {
  const container = mount(); await flush();
  clickByText(container, 'ยกเลิกการเชื่อมต่อ Bot');
  clickByText(container, 'ยืนยันยกเลิก Bot'); await flush();
  expect(telegramApi.revokeBot).toHaveBeenCalledWith();
  expect(container.textContent).not.toContain('MOCK MODE');
  expect(container.textContent).not.toContain('ลองส่งซ้ำ');
});

test('shows API failures and does not make requests without authenticated session', async () => {
  useLoginSession.mockReturnValue(null);
  const container = mount(); await flush();
  expect(container.textContent).toContain('กรุณาเข้าสู่ระบบ');
  expect(telegramApi.getBot).not.toHaveBeenCalled();
});

test('test message requires active Bot and linked account, then reports success', async () => {
  telegramApi.getLinkStatus.mockResolvedValue({ ...disconnected, status: 'connected', linked: true });
  telegramApi.sendTestMessage.mockResolvedValue({ sent: true });
  const container = mount(); await flush();
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent.includes('ส่งข้อความทดสอบ'));
  expect(button).toBeTruthy();
  expect(button.closest('.card').textContent).toContain('การเชื่อมต่อ Telegram Bot');
  expect(button.disabled).toBe(false);
  act(() => button.click()); await flush();
  expect(telegramApi.sendTestMessage).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain('ส่งข้อความทดสอบสำเร็จ');
});

test('test message stays disabled until Telegram /start linking is complete and shows the Bot deep link in the Bot section', async () => {
  telegramApi.getLinkStatus.mockResolvedValue({ ...disconnected, status: 'pending', linked: false });
  telegramApi.startLinking.mockResolvedValue({ deepLinkUrl: 'https://t.me/test_bot?start=private-link-token' });
  const container = mount(); await flush();
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent.includes('ส่งข้อความทดสอบ'));
  expect(button).toBeTruthy();
  expect(button.disabled).toBe(true);
  expect(button.closest('.card').textContent).toContain('กด Start');
  expect(button.closest('.card').querySelector('a[href*="start="]')).toBeNull();
  expect(button.closest('.card').textContent).toContain('ไม่สามารถกู้คืน URL หลังโหลดหน้าใหม่ได้');
  expect(telegramApi.startLinking).not.toHaveBeenCalled();
  expect(telegramApi.sendTestMessage).not.toHaveBeenCalled();
});

test('pending status polling hides a locally cached link when another request replaced it', async () => {
  jest.useFakeTimers();
  const oldExpiry = new Date(Date.now() + 600000).toISOString();
  const newExpiry = new Date(Date.now() + 660000).toISOString();
  telegramApi.getLinkStatus.mockResolvedValueOnce(disconnected)
    .mockResolvedValueOnce({ ...disconnected, status: 'pending', linked: false, linkExpiresAt: oldExpiry })
    .mockResolvedValue({ ...disconnected, status: 'pending', linked: false, linkExpiresAt: newExpiry });
  telegramApi.startLinking.mockResolvedValue({ deepLinkUrl: 'https://t.me/test_bot?start=stale_link_payload_123456789', expiresAt: oldExpiry });
  const container = mount();
  await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
  clickByText(container, 'สร้างลิงก์ Telegram'); await flush();
  expect(container.querySelector('a[href*="stale_link_payload_123456789"]')).not.toBeNull();
  await act(async () => { jest.advanceTimersByTime(2500); await Promise.resolve(); await Promise.resolve(); });
  expect(container.querySelector('a[href*="stale_link_payload_123456789"]')).toBeNull();
  expect(container.textContent).toContain('ไม่สามารถกู้คืน URL หลังโหลดหน้าใหม่ได้');
  jest.useRealTimers();
});

test('test message shows loading, prevents duplicate clicks, and reports errors', async () => {
  telegramApi.getLinkStatus.mockResolvedValue({ ...disconnected, status: 'connected', linked: true });
  let resolveSend;
  telegramApi.sendTestMessage.mockImplementation(() => new Promise((resolve) => { resolveSend = resolve; }));
  const container = mount(); await flush();
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent.includes('ส่งข้อความทดสอบ'));
  act(() => { button.click(); button.click(); });
  expect(telegramApi.sendTestMessage).toHaveBeenCalledTimes(1);
  expect(button.disabled).toBe(true);
  expect(button.textContent).toContain('กำลังส่ง');
  await act(async () => { resolveSend({ sent: true }); await Promise.resolve(); });
  await flush();

  telegramApi.sendTestMessage.mockRejectedValueOnce(new Error('Telegram ส่งข้อความไม่ได้'));
  act(() => button.click()); await flush();
  expect(container.textContent).toContain('Telegram ส่งข้อความไม่ได้');
});

test('allows explicit link generation after Bot registration', async () => {
  telegramApi.getBot.mockResolvedValueOnce({ configured: false, status: 'not_configured' });
  const responseExpiry = new Date(Date.now() + 600000).toISOString();
  const databaseExpiry = new Date(Math.floor(Date.parse(responseExpiry) / 1000) * 1000).toISOString();
  telegramApi.getLinkStatus.mockResolvedValueOnce(disconnected).mockResolvedValueOnce(disconnected).mockResolvedValue({ ...disconnected, status: 'pending', linked: false, linkExpiresAt: databaseExpiry });
  telegramApi.startLinking.mockResolvedValue({ deepLinkUrl: 'https://t.me/test_bot?start=auto-link-payload-123456789', expiresAt: responseExpiry });
  const container = mount(); await flush();
  setInput(container.querySelector('#telegram-bot-token'), 'synthetic-token');
  clickByText(container, 'เชื่อมต่อ Bot'); await flush();
  expect(telegramApi.startLinking).not.toHaveBeenCalled();
  clickByText(container, 'สร้างลิงก์ Telegram'); await flush();
  expect(telegramApi.startLinking).toHaveBeenCalledTimes(1);
  const botCard = [...container.querySelectorAll('.card')].find((card) => card.textContent.includes('การเชื่อมต่อ Telegram Bot'));
  expect(botCard.querySelector('a[href="https://t.me/test_bot?start=auto-link-payload-123456789"]')).not.toBeNull();
  expect(botCard.textContent).toContain('กด Start');
});

test('automatically refreshes pending link status after /start and enables test message', async () => {
  jest.useFakeTimers();
  telegramApi.getLinkStatus.mockResolvedValueOnce({ ...disconnected, status: 'pending', linked: false })
    .mockResolvedValue({ ...disconnected, status: 'connected', linked: true, telegramUsername: 'linked_user' });
  telegramApi.startLinking.mockResolvedValue({ deepLinkUrl: 'https://t.me/test_bot?start=auto-link-payload-123456789' });
  const container = mount();
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent.includes('ส่งข้อความทดสอบ'));
  expect(button.disabled).toBe(true);
  expect(telegramApi.startLinking).not.toHaveBeenCalled();
  act(() => { jest.advanceTimersByTime(3000); });
  await flush();
  expect(telegramApi.getLinkStatus).toHaveBeenCalledTimes(2);
  expect(button.disabled).toBe(false);
  expect(container.textContent).toContain('เชื่อมต่อบัญชี Telegram สำเร็จ');
  expect(container.querySelector('a[href*="start="]')).toBeNull();
  jest.useRealTimers();
});

test('does not create a new /start link after Bot registration when the account is already linked', async () => {
  telegramApi.getLinkStatus.mockResolvedValue({ ...disconnected, status: 'connected', linked: true });
  const container = mount(); await flush();
  setInput(container.querySelector('#telegram-bot-token'), 'synthetic-token');
  clickByText(container, 'เชื่อมต่อ Bot'); await flush();
  expect(telegramApi.startLinking).not.toHaveBeenCalled();
});
