import { AppState, Platform } from 'react-native';

export const ALERT_CHANNEL_ID = 'incident-alerts';

type NotificationsModule = typeof import('expo-notifications');

let cachedModule: NotificationsModule | null | undefined;
let handlerConfigured = false;
const presentedNotificationIds = new Set<string>();

/**
 * Expo Go Android SDK 53+ bỏ hỗ trợ push của expo-notifications và bắn lỗi/cảnh báo ngay khi require module.
 * Bỏ qua lazy-load trong Expo Go để tránh lỗi ồn & khựng khởi động; APK / Dev Build vẫn bật thông báo hệ thống đầy đủ.
 */
function isRunningInExpoGo(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Constants = require('expo-constants')?.default ?? require('expo-constants');
    return (
      Constants?.appOwnership === 'expo' ||
      Constants?.executionEnvironment === 'storeClient'
    );
  } catch {
    return false;
  }
}

function getNotificationsModule(): NotificationsModule | null {
  if (cachedModule !== undefined) return cachedModule;
  if (Platform.OS === 'web' || isRunningInExpoGo()) {
    cachedModule = null;
    return null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('expo-notifications') as NotificationsModule;
    if (!handlerConfigured) {
      handlerConfigured = true;
      mod.setNotificationHandler({
        handleNotification: async (notification) => {
          const data = (notification?.request?.content?.data || {}) as Record<string, unknown>;
          // Khi app đang mở trên màn hình và đã có banner cảnh báo khu vực trượt xuống thì chỉ lưu 1 mục vào khay thông báo, không bật thêm heads-up đè lên
          const suppressForegroundBanner =
            AppState.currentState === 'active' && Boolean(data.publicAlertId);
          return {
            shouldShowBanner: !suppressForegroundBanner,
            shouldShowList: true,
            shouldPlaySound: !suppressForegroundBanner,
            shouldSetBadge: false,
          };
        },
      });
    }
    cachedModule = mod;
    return mod;
  } catch {
    cachedModule = null;
    return null;
  }
}

export function addNotificationResponseListener(
  onData: (data: Record<string, string | undefined>) => void
): () => void {
  const Notifications = getNotificationsModule();
  if (!Notifications) return () => {};
  try {
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = (response.notification.request.content.data || {}) as Record<
        string,
        string | undefined
      >;
      onData(data);
    });
    return () => sub.remove();
  } catch {
    return () => {};
  }
}

export async function ensureLocalNotificationsReady(isVi: boolean): Promise<void> {
  const Notifications = getNotificationsModule();
  if (!Notifications) return;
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
  data?: Record<string, string | undefined>,
  identifier?: string
): Promise<void> {
  const dedupKey = identifier ? identifier.toLowerCase() : undefined;
  if (dedupKey) {
    if (presentedNotificationIds.has(dedupKey)) return;
    presentedNotificationIds.add(dedupKey);
    if (presentedNotificationIds.size > 200) {
      const oldest = presentedNotificationIds.values().next().value;
      if (oldest) presentedNotificationIds.delete(oldest);
    }
  }
  const Notifications = getNotificationsModule();
  if (!Notifications) return;
  try {
    const perm = await Notifications.getPermissionsAsync();
    if (perm.status !== 'granted') return;
    await Notifications.scheduleNotificationAsync({
      ...(dedupKey ? { identifier: dedupKey } : {}),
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
