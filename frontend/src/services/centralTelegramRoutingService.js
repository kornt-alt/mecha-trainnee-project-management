// Authenticated API methods for Central Telegram destinations, event routes, and delivery history.
import { api } from '../utils/api';

export const listCentralDestinations = () => api.get('/telegram/central-destinations');
export const createCentralDestination = (value) => api.post('/telegram/central-destinations', value);
export const updateCentralDestination = (id, value) => api.put(`/telegram/central-destinations/${id}`, value);
export const disableCentralDestination = (id) => api.del(`/telegram/central-destinations/${id}`);
export const discoverCentralDestinations = () => api.post('/telegram/central-destinations/discover', {});
export const listCentralRoutes = () => api.get('/telegram/central-routes');
export const saveCentralRoute = (eventType, value) => api.put(`/telegram/central-routes/${encodeURIComponent(eventType)}`, value);
export const listCentralDeliveries = ({ limit = 50, offset = 0 } = {}) => api.get(`/telegram/central-deliveries?limit=${limit}&offset=${offset}`);
export const getCentralDelivery = (id) => api.get(`/telegram/central-deliveries/${id}`);

export const sendCentralTestMessage = (destinationId) => api.post(`/telegram/central-destinations/${destinationId}/test-message`, {});

export const listAmbiguousCentralDeliveries = ({ limit = 25, offset = 0 } = {}) =>
  api.get(`/telegram/central-deliveries/ambiguous?limit=${limit}&offset=${offset}`);
export const getCentralDeliveryReconciliation = (id) => api.get(`/telegram/central-deliveries/${id}/reconciliation`);
export const reconcileCentralDelivery = (id, value) => api.post(`/telegram/central-deliveries/${id}/reconcile`, value);
