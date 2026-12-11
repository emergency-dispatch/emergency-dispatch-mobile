import { vi } from 'vitest';

export const Accuracy = { Balanced: 3, High: 4 };
export const getForegroundPermissionsAsync = vi.fn(async () => ({ status: 'granted' }));
export const requestForegroundPermissionsAsync = vi.fn(async () => ({ status: 'granted' }));
export const getLastKnownPositionAsync = vi.fn(async () => null);
export const getCurrentPositionAsync = vi.fn(async () => null);
export const reverseGeocodeAsync = vi.fn(async () => []);
