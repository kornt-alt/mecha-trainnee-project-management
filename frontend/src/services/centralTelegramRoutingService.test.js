// Verifies Central Telegram routing operations use the shared authenticated API client.
import { api } from '../utils/api';
import * as routingApi from './centralTelegramRoutingService';

jest.mock('../utils/api', () => ({ api: { get: jest.fn(), post: jest.fn(), put: jest.fn(), del: jest.fn() } }));

test('calls verified Central destination, route and delivery endpoints', async () => {
  api.get.mockResolvedValue({ items: [] }); api.post.mockResolvedValue({ id: 1 }); api.put.mockResolvedValue({}); api.del.mockResolvedValue({});
  await routingApi.listCentralDestinations(); expect(api.get).toHaveBeenCalledWith('/telegram/central-destinations');
  await routingApi.createCentralDestination({ displayName: 'Ops' }); expect(api.post).toHaveBeenCalledWith('/telegram/central-destinations', { displayName: 'Ops' });
  await routingApi.updateCentralDestination(1, {}); expect(api.put).toHaveBeenCalledWith('/telegram/central-destinations/1', {});
  await routingApi.disableCentralDestination(1); expect(api.del).toHaveBeenCalledWith('/telegram/central-destinations/1');
  await routingApi.discoverCentralDestinations(); expect(api.post).toHaveBeenCalledWith('/telegram/central-destinations/discover', {});
  await routingApi.listCentralRoutes(); expect(api.get).toHaveBeenCalledWith('/telegram/central-routes');
  await routingApi.saveCentralRoute('TASK_ASSIGNED', { destinationIds: [1] }); expect(api.put).toHaveBeenCalledWith('/telegram/central-routes/TASK_ASSIGNED', { destinationIds: [1] });
  await routingApi.listCentralDeliveries({ limit: 25, offset: 50 }); expect(api.get).toHaveBeenCalledWith('/telegram/central-deliveries?limit=25&offset=50');
});
