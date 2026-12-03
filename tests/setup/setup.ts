import { beforeEach, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert, Platform } from 'react-native';

beforeEach(() => {
  (AsyncStorage as any).__store.clear();
  vi.mocked(AsyncStorage.getItem).mockClear();
  vi.mocked(AsyncStorage.setItem).mockClear();
  vi.mocked(AsyncStorage.removeItem).mockClear();
  vi.mocked(AsyncStorage.clear).mockClear();
  vi.mocked(Alert.alert).mockClear();
  (Platform as any).OS = 'android';
});
