// frontend/src/services/centralTelegramBotService.js — Uses the authenticated Central Bot management API.
import { api } from '../utils/api';

export const getCentralBotStatus = () => api.get('/telegram/central-bot');
export const connectCentralBot = (token) => api.post('/telegram/central-bot', { token });
export const replaceCentralBot = (token) => api.put('/telegram/central-bot', { token });
export const disconnectCentralBot = () => api.del('/telegram/central-bot');
