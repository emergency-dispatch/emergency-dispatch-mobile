import { vi } from 'vitest';

const store = new Map<string, string>();

const AsyncStorage = {
  __store: store,
  getItem: vi.fn(async (key: string) => (store.has(key) ? store.get(key)! : null)),
  setItem: vi.fn(async (key: string, value: string) => {
    store.set(key, value);
  }),
  removeItem: vi.fn(async (key: string) => {
    store.delete(key);
  }),
  clear: vi.fn(async () => {
    store.clear();
  }),
};

export default AsyncStorage;
