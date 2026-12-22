// frontend/src/components/admin/CentralTelegramBotSettings.test.js — Exercises the Admin Central Bot settings UI states.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CentralTelegramBotSettings from './CentralTelegramBotSettings';
import RequireAdmin from './RequireAdmin';
import * as centralBotApi from '../../services/centralTelegramBotService';
import { useLoginSession } from '../../utils/session';
import { api } from '../../utils/api';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('../../utils/session', () => ({ useLoginSession: jest.fn() }));
jest.mock('../../utils/api', () => ({ api: { get: jest.fn() } }));
jest.mock('./CentralTelegramRoutingPanel', () => () => <div>Routing panel</div>);
jest.mock('../../services/centralTelegramBotService', () => ({
  getCentralBotStatus: jest.fn(), connectCentralBot: jest.fn(), replaceCentralBot: jest.fn(), disconnectCentralBot: jest.fn(),
}));
jest.mock('react-router-dom', () => ({ Link: ({ children, ...props }) => <a {...props}>{children}</a> }));

let mounts = [];
const connected = { configured: true, status: 'connected', botUsername: 'central_mecha_bot', displayName: 'MECHA Central', botVersion: 1 };
function mount(element = <CentralTelegramBotSettings />) {
  const container = document.createElement('div'); document.body.appendChild(container);
  const root = createRoot(container); mounts.push({ root, container });
  act(() => root.render(element));
  return container;
}
async function flush() { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); }
function setInput(input, value) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  act(() => { setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
}
function click(container, label) {
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent.includes(label));
  if (!button) throw new Error(`button not found: ${label}`);
  act(() => button.click());
  return button;
}

beforeEach(() => {
  jest.clearAllMocks();
  useLoginSession.mockReturnValue({ token: 'jwt', role: 'ADMIN', employeeId: 'admin', user: { userid: 'admin', role: 'ADMIN' } });
  api.get.mockResolvedValue({ userid: 'admin', role: 'ADMIN' });
  centralBotApi.getCentralBotStatus.mockResolvedValue({ configured: false, status: 'not_configured' });
  centralBotApi.connectCentralBot.mockResolvedValue(connected);
  centralBotApi.replaceCentralBot.mockResolvedValue(connected);
  centralBotApi.disconnectCentralBot.mockResolvedValue({ ...connected, configured: false, status: 'disconnected' });
});
afterEach(() => mounts.splice(0).forEach(({ root, container }) => { act(() => root.unmount()); container.remove(); }));

test('renders Central Bot status and metadata', async () => {
  centralBotApi.getCentralBotStatus.mockResolvedValue(connected);
  const container = mount(); await flush();
  expect(container.textContent).toContain('เชื่อมต่อแล้ว');
  expect(container.textContent).toContain('@central_mecha_bot');
  expect(container.textContent).toContain('MECHA Central');
});

test('connects and replaces Bot credentials while clearing the input', async () => {
  const container = mount(); await flush();
  const input = container.querySelector('#central-telegram-bot-token');
  setInput(input, 'temporary-test-token');
  const connectButton = [...container.querySelectorAll('button')].find((item) => item.textContent.includes('เชื่อมต่อ Bot'));
  await act(async () => { connectButton.click(); await Promise.resolve(); await Promise.resolve(); });
  expect(input.value).toBe('');
  expect(centralBotApi.connectCentralBot).toHaveBeenCalledWith('temporary-test-token');
  await flush();
  expect(container.textContent).toContain('เชื่อมต่อ Telegram Bot สำเร็จ');

  centralBotApi.getCentralBotStatus.mockResolvedValue(connected);
  const configured = mount(); await flush();
  const replaceInput = configured.querySelector('#central-telegram-bot-token');
  setInput(replaceInput, 'replacement-test-token');
  const replaceButton = [...configured.querySelectorAll('button')].find((item) => item.textContent.includes('เปลี่ยน Bot'));
  await act(async () => { replaceButton.click(); await Promise.resolve(); await Promise.resolve(); });
  expect(centralBotApi.replaceCentralBot).toHaveBeenCalledWith('replacement-test-token');
  await flush();
});

test('requires disconnect confirmation and handles loading and errors', async () => {
  let finish;
  centralBotApi.disconnectCentralBot.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  centralBotApi.getCentralBotStatus.mockResolvedValue(connected);
  const container = mount(); await flush();
  click(container, 'ยกเลิกการเชื่อมต่อ');
  expect(centralBotApi.disconnectCentralBot).not.toHaveBeenCalled();
  const confirmButton = [...container.querySelectorAll('button')].find((item) => item.textContent.includes('ยืนยันยกเลิก'));
  await act(async () => { confirmButton.click(); await Promise.resolve(); });
  expect(centralBotApi.disconnectCentralBot).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain('กำลังยกเลิกการเชื่อมต่อ...');
  await act(async () => { finish({ configured: false, status: 'disconnected' }); await Promise.resolve(); });
  await flush();

  centralBotApi.getCentralBotStatus.mockRejectedValueOnce(new Error('โหลดสถานะไม่สำเร็จ'));
  const failed = mount(); await flush();
  expect(failed.textContent).toContain('โหลดสถานะไม่สำเร็จ');

  const connectFailure = mount(); await flush();
  setInput(connectFailure.querySelector('#central-telegram-bot-token'), 'rejected-token');
  centralBotApi.replaceCentralBot.mockRejectedValueOnce(new Error('Token ไม่ถูกต้อง'));
  const failureButton = [...connectFailure.querySelectorAll('button')].find((item) => item.textContent.includes('เปลี่ยน Bot'));
  await act(async () => { failureButton.click(); await Promise.resolve(); await Promise.resolve(); });
  await flush();
  expect(connectFailure.textContent).toContain('Token ไม่ถูกต้อง');
});


test('prevents duplicate connect submissions while the request is pending', async () => {
  let finish;
  centralBotApi.connectCentralBot.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  const container = mount(); await flush();
  setInput(container.querySelector('#central-telegram-bot-token'), 'single-submit-token');
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent.includes('เชื่อมต่อ Bot'));
  await act(async () => { button.click(); await Promise.resolve(); });
  const loadingButton = [...container.querySelectorAll('button')].find((item) => item.textContent.includes('กำลังตรวจสอบ'));
  expect(loadingButton.disabled).toBe(true);
  await act(async () => { button.click(); await Promise.resolve(); });
  expect(centralBotApi.connectCentralBot).toHaveBeenCalledTimes(1);
  await act(async () => { finish(connected); await Promise.resolve(); });
  await flush();
});

test('Admin guard blocks employee sessions and verifies Admin role with the backend', async () => {
  useLoginSession.mockReturnValue({ token: 'jwt', role: 'USER', employeeId: 'emp-1', user: { userid: 'emp-1', role: 'USER' } });
  const denied = mount(<RequireAdmin><CentralTelegramBotSettings /></RequireAdmin>);
  await flush();
  expect(denied.textContent).toContain('หน้านี้สำหรับผู้ดูแลระบบ');
  expect(centralBotApi.getCentralBotStatus).not.toHaveBeenCalled();

  useLoginSession.mockReturnValue({ token: 'jwt', role: 'ADMIN', employeeId: 'admin', user: { userid: 'admin', role: 'ADMIN' } });
  api.get.mockResolvedValueOnce({ user: { userid: 'admin', role: 'ADMIN' } });
  const allowed = mount(<RequireAdmin><div>Central control</div></RequireAdmin>);
  await flush();
  expect(api.get).toHaveBeenCalledWith('/auth/me');
  expect(allowed.textContent).toContain('Central control');

  api.get.mockResolvedValueOnce({ user: { userid: 'admin', role: 'USER' } });
  const unverified = mount(<RequireAdmin><div>Must stay hidden</div></RequireAdmin>);
  await flush();
  expect(unverified.textContent).toContain('หน้านี้สำหรับผู้ดูแลระบบ');
  expect(unverified.textContent).not.toContain('Must stay hidden');
});
