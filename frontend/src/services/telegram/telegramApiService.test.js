import { api } from '../../utils/api';
import * as telegramApi from './telegramApiService';

jest.mock('../../utils/api', () => ({ api: { get: jest.fn(), post: jest.fn(), put: jest.fn(), del: jest.fn() } }));

beforeEach(() => jest.clearAllMocks());

test('uses existing Bot routes for registration, replacement, metadata, and revoke', async () => {
  api.get.mockResolvedValue({ configured: false });
  await telegramApi.getBot();
  expect(api.get).toHaveBeenCalledWith('/telegram/bot');
  api.post.mockResolvedValue({ configured: true });
  await telegramApi.registerBot('token', false);
  expect(api.post).toHaveBeenCalledWith('/telegram/bot', { token: 'token' });
  api.put.mockResolvedValue({ configured: true });
  await telegramApi.registerBot('token', true);
  expect(api.put).toHaveBeenCalledWith('/telegram/bot', { token: 'token' });
  api.del.mockResolvedValue({ status: 'revoked' });
  await telegramApi.revokeBot();
  expect(api.del).toHaveBeenCalledWith('/telegram/bot');
});

test('uses existing link, preference, and delivery routes without employee IDs', async () => {
  api.post.mockResolvedValue({ deepLinkUrl: 'https://t.me/bot?start=secret', expiresAt: 'date' });
  await telegramApi.startLinking();
  expect(api.post).toHaveBeenCalledWith('/telegram/link', {});
  api.get.mockResolvedValue({ status: 'pending' });
  await telegramApi.getLinkStatus();
  expect(api.get).toHaveBeenCalledWith('/telegram/link');
  api.del.mockResolvedValue({ disconnected: true });
  await telegramApi.disconnectLink();
  expect(api.del).toHaveBeenCalledWith('/telegram/link');
  api.get.mockResolvedValue({ TASK_ASSIGNED: true });
  await telegramApi.getPreferences();
  expect(api.get).toHaveBeenCalledWith('/telegram/preferences');
  api.put.mockResolvedValue({ TASK_ASSIGNED: false });
  await telegramApi.updatePreferences({ TASK_ASSIGNED: false });
  expect(api.put).toHaveBeenCalledWith('/telegram/preferences', { TASK_ASSIGNED: false });
  api.get.mockResolvedValue({ items: [] });
  await expect(telegramApi.getDeliveryHistory()).resolves.toEqual([]);
  expect(api.get).toHaveBeenCalledWith('/telegram/deliveries');
});


test('posts test-message without supplying an employee ID', async () => {
  api.post.mockResolvedValue({ sent: true });
  await telegramApi.sendTestMessage();
  expect(api.post).toHaveBeenCalledWith('/telegram/test-message', {});
});
