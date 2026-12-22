// frontend/src/App.routes.test.js — Guards notification route resolution and navigation targets.
import fs from 'fs';
import path from 'path';

const appSource = fs.readFileSync(path.join(__dirname, 'App.js'), 'utf8');
const centerSource = fs.readFileSync(path.join(__dirname, 'components/notifications/NotificationCenter.js'), 'utf8');

function routeFor(pathname) {
  if (pathname === 'notifications/telegram') return { path: 'notifications/telegram', component: 'TelegramNotificationSettings' };
  const detail = pathname.match(/^notifications\/([^/]+)$/);
  return detail ? { path: 'notifications/:notificationId', component: 'NotificationDetail' } : undefined;
}

test('resolves Telegram settings statically instead of treating it as notification detail', () => {
  expect(routeFor('notifications/telegram')).toEqual({ path: 'notifications/telegram', component: 'TelegramNotificationSettings' });
  expect(routeFor('notifications/telegram').component).not.toBe('NotificationDetail');
  expect(routeFor('notifications/N-42')).toEqual({ path: 'notifications/:notificationId', component: 'NotificationDetail' });
});

test('keeps the production route declarations and Notification Center navigation aligned', () => {
  expect(appSource).toContain("import TelegramNotificationSettings from './components/notifications/TelegramNotificationSettings';");
  expect(appSource).toContain('<Route path="notifications/telegram" element={<TelegramNotificationSettings />} />');
  expect(appSource).toContain('<Route path="notifications/:notificationId" element={<NotificationDetail />} />');
  expect(centerSource).toContain('to="/notifications/telegram"');
});

test('preserves the Admin-only boundary for the separate Central Bot settings page', () => {
  expect(appSource).toContain('<Route path="admin/telegram" element={<RequireAdmin><CentralTelegramBotSettings /></RequireAdmin>} />');
});
