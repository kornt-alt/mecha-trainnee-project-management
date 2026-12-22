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

test('sends a Central test message to the selected configured destination', async () => {
  api.post.mockResolvedValue({ sent: true, messageId: '710' });
  await routingApi.sendCentralTestMessage(4);
  expect(api.post).toHaveBeenCalledWith('/telegram/central-destinations/4/test-message', {});
});


test('uses the Admin reconciliation API contract without client identity fields', async () => {
  api.get.mockResolvedValue({ items: [], total: 0, limit: 25, offset: 0 });
  api.post.mockResolvedValue({ id: 1, resultingState: 'retry_authorized' });
  await routingApi.listAmbiguousCentralDeliveries({ limit: 25, offset: 50 });
  expect(api.get).toHaveBeenCalledWith('/telegram/central-deliveries/ambiguous?limit=25&offset=50');
  await routingApi.getCentralDeliveryReconciliation(12);
  expect(api.get).toHaveBeenCalledWith('/telegram/central-deliveries/12/reconciliation');
  await routingApi.reconcileCentralDelivery(12, { decisionType: 'manual_retry_authorized', attemptId: 55, reason: 'Reviewed', confirmDuplicateRisk: true });
  expect(api.post).toHaveBeenCalledWith('/telegram/central-deliveries/12/reconcile', {
    decisionType: 'manual_retry_authorized', attemptId: 55, reason: 'Reviewed', confirmDuplicateRisk: true,
  });
});

test('preserves BIGINT reconciliation identifiers exactly in request paths', async () => {
  api.get.mockResolvedValue({}); api.post.mockResolvedValue({});
  const deliveryId = '9007199254740993';
  const attemptId = '18446744073709551615';
  await routingApi.getCentralDeliveryReconciliation(deliveryId);
  expect(api.get).toHaveBeenCalledWith(`/telegram/central-deliveries/${deliveryId}/reconciliation`);
  await routingApi.reconcileCentralDelivery(deliveryId, { decisionType: 'confirmed_delivered', attemptId, reason: 'verified' });
  expect(api.post).toHaveBeenCalledWith(`/telegram/central-deliveries/${deliveryId}/reconcile`, {
    decisionType: 'confirmed_delivered', attemptId, reason: 'verified',
  });
});
