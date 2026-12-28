// frontend/src/services/telegram/telegramApiService.js — Calls authenticated Telegram backend routes.
import { api } from '../../utils/api';

export const getBot = () => api.get('/telegram/bot');
export const registerBot = (token, configured) => (configured
  ? api.put('/telegram/bot', { token })
  : api.post('/telegram/bot', { token }));
export const revokeBot = () => api.del('/telegram/bot');
export const getLinkStatus = () => api.get('/telegram/link');
export const startLinking = () => api.post('/telegram/link', {});
export const disconnectLink = () => api.del('/telegram/link');
export const getPreferences = () => api.get('/telegram/preferences');
export const updatePreferences = (preferences) => api.put('/telegram/preferences', preferences);
export const getDeliveryHistory = async () => {
  const result = await api.get('/telegram/deliveries');
  return Array.isArray(result?.items) ? result.items : [];
};

export const sendTestMessage = () => api.post('/telegram/test-message', {});
