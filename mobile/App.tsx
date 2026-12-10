import 'react-native-gesture-handler';
import React, { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider } from './store/AuthContext';
import { RootNavigator } from './navigation/RootNavigator';
import { PushNotificationService } from './services/pushNotifications';

export default function App() {
  useEffect(() => {
    // Initialize notification channels and register push token for background notifications
    PushNotificationService.registerForPushNotifications().catch(() => {});
  }, []);

  return (
    <SafeAreaProvider>
      <AuthProvider>
        <StatusBar style="dark" />
        <RootNavigator />
      </AuthProvider>
    </SafeAreaProvider>
  );
}
