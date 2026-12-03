import { describe, it, expect, vi, beforeEach } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import i18n, { resources, changeAppLanguage, getCurrentLanguage, APP_LANGUAGE_KEY } from '@/i18n';

function flattenKeys(obj: Record<string, any>, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      Object.assign(out, flattenKeys(v, key));
    } else {
      out[key] = String(v ?? '');
    }
  }
  return out;
}

function extractVars(val: string): string[] {
  const matches = val.match(/\{\{\s*[^}]+\s*\}\}/g) || [];
  return matches.map((m) => m.replace(/\s+/g, '')).sort();
}

describe('Mobile i18n (vi / en dictionaries & runtime)', () => {
  const viFlat = flattenKeys(resources.vi.translation as any);
  const enFlat = flattenKeys(resources.en.translation as any);

  beforeEach(async () => {
    await i18n.changeLanguage('vi');
  });

  it('vi and en dictionaries contain identical translation keys', () => {
    const viKeys = Object.keys(viFlat).sort();
    const enKeys = Object.keys(enFlat).sort();
    expect(viKeys).toEqual(enKeys);
  });

  it('contains no empty translation values in either vi or en', () => {
    const emptyVi = Object.entries(viFlat).filter(([, v]) => !v.trim()).map(([k]) => k);
    const emptyEn = Object.entries(enFlat).filter(([, v]) => !v.trim()).map(([k]) => k);
    expect(emptyVi).toEqual([]);
    expect(emptyEn).toEqual([]);
  });

  it('keeps identical {{interpolation}} placeholders across vi and en keys', () => {
    const mismatched: string[] = [];
    for (const key of Object.keys(viFlat)) {
      if (enFlat[key] === undefined) continue;
      const viVars = extractVars(viFlat[key]);
      const enVars = extractVars(enFlat[key]);
      if (JSON.stringify(viVars) !== JSON.stringify(enVars)) {
        mismatched.push(`${key}: vi=${viVars.join(',')} vs en=${enVars.join(',')}`);
      }
    }
    expect(mismatched).toEqual([]);
  });

  it('defaults runtime language to vi via getCurrentLanguage()', () => {
    expect(getCurrentLanguage()).toBe('vi');
  });

  it('changeAppLanguage switches active language to en and persists APP_LANGUAGE_KEY', async () => {
    await changeAppLanguage('en');
    expect(getCurrentLanguage()).toBe('en');
    expect(await AsyncStorage.getItem(APP_LANGUAGE_KEY)).toBe('en');
  });

  it('changeAppLanguage stays resilient when AsyncStorage.setItem throws', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('Storage full'));

    await expect(changeAppLanguage('en')).resolves.toBeUndefined();
    expect(getCurrentLanguage()).toBe('en');
    errSpy.mockRestore();
  });
});
