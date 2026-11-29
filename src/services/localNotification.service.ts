import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

export const ALERT_CHANNEL_ID = 'incident-alerts';

try {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
} catch {
  // Ignore on runtimes without native notifications module
}

export async function ensureLocalNotificationsReady(isVi: boolean): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(ALERT_CHANNEL_ID, {
        name: isVi ? 'Cảnh báo & giao nhiệm vụ khẩn cấp' : 'Emergency Alerts & Missions',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 500, 200, 500],
        lightColor: '#DC2626',
        sound: 'default',
      });
    }
    const current = await Notifications.getPermissionsAsync();
    if (current.status !== 'granted') {
      await Notifications.requestPermissionsAsync();
    }
  } catch {
    // Non-blocking: in-app alerts still work if user denies permission
  }
}

// ponytail: local system notification (works while app is foreground/background alive); add FCM + google-services.json if delivery when app is force-killed is needed
export async function presentLocalNotification(
  title: string,
  body: string,
  data?: Record<string, string | undefined>
): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const perm = await Notifications.getPermissionsAsync();
    if (perm.status !== 'granted') return;
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        data: data || {},
        sound: 'default',
        ...(Platform.OS === 'android' ? { channelId: ALERT_CHANNEL_ID } : {}),
      },
      trigger: null,
    });
  } catch {
    // Non-blocking fallback
  }
}
