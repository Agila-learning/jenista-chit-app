import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { secureStorage } from './storage';
import { getActiveBaseUrl } from './dataSync';

// Configure how incoming notifications are presented when app is foregrounded or backgrounded
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
    priority: Notifications.AndroidNotificationPriority.MAX,
  }),
});

export class PushNotificationService {
  private static isInitialized = false;

  /**
   * Initialize push notification channel, request permissions, and register token
   */
  static async registerForPushNotifications(userId?: string, phone?: string, role?: string): Promise<string | null> {
    try {
      // 1. Android notification channel configuration
      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync('default', {
          name: 'Jenista Chit Alerts',
          importance: Notifications.AndroidImportance.MAX,
          vibrationPattern: [0, 250, 250, 250],
          lightColor: '#D7A928',
          enableLights: true,
          enableVibrate: true,
          showBadge: true,
          sound: 'default',
        });
      }

      // 2. Request permissions
      const { status: existingStatus } = await Notifications.getPermissionsAsync();
      let finalStatus = existingStatus;

      if (existingStatus !== 'granted') {
        const { status } = await Notifications.requestPermissionsAsync();
        finalStatus = status;
      }

      if (finalStatus !== 'granted') {
        console.warn('Push notification permissions not granted');
        return null;
      }

      // 3. Get native FCM device push token, plus Expo push token fallback with EAS projectId
      let token: string | null = null;
      let expoToken: string | null = null;
      try {
        const deviceTokenResult = await Notifications.getDevicePushTokenAsync();
        if (deviceTokenResult?.data) {
          token = String(deviceTokenResult.data);
        }
      } catch {}

      try {
        const expoTokenResult = await Notifications.getExpoPushTokenAsync({
          projectId: '2991a034-1521-4a60-8e01-b2e84dfd791d',
        });
        if (expoTokenResult?.data) {
          expoToken = String(expoTokenResult.data);
        }
      } catch {}

      const effectiveToken = token || expoToken;
      if (!effectiveToken) return null;

      // 4. Save token in local storage
      await secureStorage.setItem('fcm_push_token', effectiveToken);
      if (expoToken) {
        await secureStorage.setItem('expo_push_token', expoToken);
      }

      // 5. Register with backend whenever user identity is known
      const cleanId = userId ? String(userId).trim() : '';
      const cleanPhone = phone ? String(phone).replace(/\D/g, '').slice(-10) : '';
      if (cleanId || cleanPhone) {
        try {
          const baseUrl = await getActiveBaseUrl();
          await fetch(`${baseUrl}/customers/fcm-token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userId: cleanId || undefined,
              phone: cleanPhone || undefined,
              role: role || undefined,
              fcmToken: effectiveToken,
              expoPushToken: expoToken || undefined,
              platform: Platform.OS,
            }),
          });
        } catch (e) {
          console.warn('Failed to upload FCM token to backend:', e);
        }
      }

      this.isInitialized = true;
      return effectiveToken;
    } catch (error) {
      console.warn('PushNotificationService registration error:', error);
      return null;
    }
  }

  /**
   * Schedule a local test or reminder notification
   */
  static async triggerLocalNotification(title: string, body: string, data?: any) {
    try {
      await Notifications.scheduleNotificationAsync({
        content: {
          title,
          body,
          data: data || {},
          sound: true,
          priority: Notifications.AndroidNotificationPriority.MAX,
        },
        trigger: null, // Send immediately
      });
    } catch (e) {
      console.warn('Trigger local notification error:', e);
    }
  }
}

