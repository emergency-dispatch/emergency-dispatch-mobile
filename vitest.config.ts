import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  define: {
    __DEV__: false,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      'react-native': path.resolve(__dirname, 'tests/setup/mocks/react-native.ts'),
      '@react-native-async-storage/async-storage': path.resolve(__dirname, 'tests/setup/mocks/async-storage.ts'),
      'expo-localization': path.resolve(__dirname, 'tests/setup/mocks/expo-localization.ts'),
      'expo-image-picker': path.resolve(__dirname, 'tests/setup/mocks/expo-image-picker.ts'),
      'expo-location': path.resolve(__dirname, 'tests/setup/mocks/expo-location.ts'),
      'expo-audio': path.resolve(__dirname, 'tests/setup/mocks/expo-audio.ts'),
      'expo': path.resolve(__dirname, 'tests/setup/mocks/expo.ts'),
      'lucide-react-native': path.resolve(__dirname, 'tests/setup/mocks/lucide-react-native.ts'),
    },
  },
  test: {
    environment: 'node',
    globals: true,
    setupFiles: ['./tests/setup/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
    restoreMocks: true,
  },
});
