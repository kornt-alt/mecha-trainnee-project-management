// Application-level Telegram notification service bridging rules, providers, and adapters.
import { resolveTelegramRecipients } from '../../utils/telegramNotificationRules';
import * as linkingProvider from './mockTelegramLinkingProvider';
import * as preferencesProvider from './mockTelegramPreferencesProvider';
import * as deliveryAdapter from './mockTelegramDeliveryAdapter';

export function dispatchTelegramWorkflowEvent(event, { employees = [], actorId = null, simulateFailure = false } = {}) {
  if (!event || !event.eventId || !event.type) return [];
  const recipients = resolveTelegramRecipients(event, { employees, actorId });
  return recipients.map((recipient) => {
    const linkStatus = linkingProvider.getLinkStatus(recipient.employeeId);
    const preferences = preferencesProvider.getPreferences(recipient.employeeId);
    return deliveryAdapter.deliver({
      event,
      recipient,
      linkStatus,
      preferences,
      simulateFailure,
    });
  });
}

export { linkingProvider, preferencesProvider, deliveryAdapter };
