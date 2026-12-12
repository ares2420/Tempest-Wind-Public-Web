export type NotificationPermissionState = NotificationPermission | 'unsupported';

export function getNotificationPermission(): NotificationPermissionState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermissionState> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

const lastSentByTag = new Map<string, number>();

export function sendBrowserNotification(params: {
  title: string;
  body: string;
  tag: string;
  cooldownMs?: number;
  enabled: boolean;
}): boolean {
  const { title, body, tag, cooldownMs = 5 * 60_000, enabled } = params;
  if (!enabled) return false;
  if (getNotificationPermission() !== 'granted') return false;

  const now = Date.now();
  const last = lastSentByTag.get(tag) ?? 0;
  if (now - last < cooldownMs) return false;

  try {
    new Notification(title, {
      body,
      tag,
      silent: false,
    });
    lastSentByTag.set(tag, now);
    return true;
  } catch {
    return false;
  }
}
