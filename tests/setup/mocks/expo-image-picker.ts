import { vi } from 'vitest';

export const requestCameraPermissionsAsync = vi.fn(async () => ({ status: 'granted' }));
export const launchCameraAsync = vi.fn(async () => ({ canceled: true, assets: [] }));
export const requestMediaLibraryPermissionsAsync = vi.fn(async () => ({ status: 'granted' }));
export const launchImageLibraryAsync = vi.fn(async () => ({ canceled: true, assets: [] }));
