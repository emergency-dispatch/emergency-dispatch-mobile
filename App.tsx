import React, { useState } from 'react';
import './src/i18n';
import { Alert, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { RootNavigator } from './src/navigation';
import { AppNotificationModal, AppSplashScreen } from './src/components/common';
import { incidentService } from './src/services/incident.service';
import { useAppStore } from './src/store';

// Keep native Alert.alert to ensure reliable modal-over-modal display on iOS and Android
const originalAlert = Alert.alert;
Alert.alert = (title, message, buttons, options) => {
  return originalAlert(title, message, buttons, options);
};

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 2,
      refetchOnWindowFocus: false,
    },
  },
});

const MIN_SPLASH_MS = 2000;
const MAX_SPLASH_WAIT_MS = 6000;

export default function App() {
  const initAuth = useAppStore((state) => state.initAuth);
  const [showSplash, setShowSplash] = useState(true);
  const [splashReady, setSplashReady] = useState(false);

  React.useEffect(() => {
    let active = true;
    SplashScreen.hideAsync().catch(() => {});

    const waitMin = new Promise<void>((resolve) => setTimeout(resolve, MIN_SPLASH_MS));
    const waitBootOrCap = Promise.race([
      Promise.allSettled([initAuth(), incidentService.getServiceArea()]).then(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, MAX_SPLASH_WAIT_MS)),
    ]);

    void Promise.all([waitMin, waitBootOrCap]).then(() => {
      if (active) setSplashReady(true);
    });

    return () => {
      active = false;
    };
  }, [initAuth]);

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <View style={{ flex: 1 }}>
          <RootNavigator />
          <AppNotificationModal />
          {showSplash && (
            <AppSplashScreen
              readyToDismiss={splashReady}
              onFinish={() => setShowSplash(false)}
            />
          )}
        </View>
        <StatusBar style="dark" />
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
