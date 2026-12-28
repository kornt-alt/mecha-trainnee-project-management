// frontend/src/services/centralTelegramBotService.test.js — Verifies Central Bot calls use the shared authenticated client.
import { api } from '../utils/api';
import * as centralBotApi from './centralTelegramBotService';

jest.mock('../utils/api', () => ({ api: { get: jest.fn(), post: jest.fn(), put: jest.fn(), del: jest.fn() } }));

beforeEach(() => jest.clearAllMocks());

test('uses the authenticated Central Bot management endpoints', async () => {
  api.get.mockResolvedValue({ configured: false });
  await centralBotApi.getCentralBotStatus();
  expect(api.get).toHaveBeenCalledWith('/telegram/central-bot');
  api.post.mockResolvedValue({ status: 'connected' });
  await centralBotApi.connectCentralBot('test-token');
  expect(api.post).toHaveBeenCalledWith('/telegram/central-bot', { token: 'test-token' });
  api.put.mockResolvedValue({ status: 'connected' });
  await centralBotApi.replaceCentralBot('test-token');
  expect(api.put).toHaveBeenCalledWith('/telegram/central-bot', { token: 'test-token' });
  api.del.mockResolvedValue({ status: 'disconnected' });
  await centralBotApi.disconnectCentralBot();
  expect(api.del).toHaveBeenCalledWith('/telegram/central-bot');
});
