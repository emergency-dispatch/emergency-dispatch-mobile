import { vi } from 'vitest';

const listeners = new Set<(state: string) => void>();

export const Platform = {
  OS: 'android' as 'android' | 'ios' | 'web',
  select: <T>(obj: Partial<Record<'android' | 'ios' | 'web' | 'default', T>>) =>
    obj[Platform.OS] ?? obj.default,
};

export const Alert = {
  alert: vi.fn(),
};

export const AppState = {
  currentState: 'active',
  addEventListener: vi.fn((_event: string, cb: (state: string) => void) => {
    listeners.add(cb);
    return { remove: () => listeners.delete(cb) };
  }),
  __emit: (nextState: string) => {
    AppState.currentState = nextState;
    listeners.forEach((cb) => cb(nextState));
  },
};

export const Dimensions = {
  get: vi.fn(() => ({ width: 390, height: 844 })),
};

export const NativeModules: Record<string, any> = {};

export const TurboModuleRegistry = {
  get: vi.fn(() => null),
  getEnforcing: vi.fn(() => null),
};

export default { Platform, Alert, AppState, Dimensions, NativeModules, TurboModuleRegistry };
