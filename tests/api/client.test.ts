import { describe, it, expect, vi, beforeEach } from 'vitest';
import axios from 'axios';
import { apiClient, apiService } from '@/api/client';
import { storage } from '@/services/storage';
import { AppConfig } from '@/constants/config';
import i18n from '@/i18n';

describe('apiClient & apiService', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await i18n.changeLanguage('vi');
  });

  it('attaches Bearer JWT token and Accept-Language header on outgoing requests', async () => {
    await storage.setItem(AppConfig.STORAGE_KEYS.AUTH_TOKEN, 'jwt-mobile-123');
    await i18n.changeLanguage('en');

    const handlers = (apiClient.interceptors.request as any).handlers;
    const fulfilled = handlers[0].fulfilled;
    const cfg = await fulfilled({ headers: {} });

    expect(cfg.headers.Authorization).toBe('Bearer jwt-mobile-123');
    expect(cfg.headers['Accept-Language']).toBe('en-US,en;q=0.9,vi;q=0.8');
  });

  it('omits Authorization header when no token is stored and defaults Accept-Language to vi', async () => {
    const handlers = (apiClient.interceptors.request as any).handlers;
    const fulfilled = handlers[0].fulfilled;
    const cfg = await fulfilled({ headers: {} });

    expect(cfg.headers.Authorization).toBeUndefined();
    expect(cfg.headers['Accept-Language']).toBe('vi-VN,vi;q=0.9,en;q=0.8');
  });

  it('normalizes array validation errors from server response into single message', async () => {
    const resRejected = (apiClient.interceptors.response as any).handlers[0].rejected;
    await expect(
      resRejected({
        config: { headers: {} },
        response: { status: 400, data: { errors: ['Field A required', 'Field B invalid'] } },
      }),
    ).rejects.toThrow('Field A required\nField B invalid');
  });

  it('normalizes ASP.NET ProblemDetails dictionary errors into single message', async () => {
    const resRejected = (apiClient.interceptors.response as any).handlers[0].rejected;
    await expect(
      resRejected({
        config: { headers: {} },
        response: {
          status: 422,
          data: { errors: { Phone: ['Invalid phone'], Email: ['Duplicate email'] } },
        },
      }),
    ).rejects.toThrow('Invalid phone\nDuplicate email');
  });

  it('normalizes direct string and network error messages', async () => {
    const resRejected = (apiClient.interceptors.response as any).handlers[0].rejected;
    await expect(
      resRejected({
        config: { headers: {} },
        response: { status: 400, data: 'Plain error text' },
      }),
    ).rejects.toThrow('Plain error text');

    await expect(
      resRejected({
        config: { headers: {} },
        message: 'Network Error',
      }),
    ).rejects.toThrow('Không thể kết nối đến máy chủ');
  });

  it('refreshes access token on 401 and retries original request', async () => {
    await storage.setItem(AppConfig.STORAGE_KEYS.REFRESH_TOKEN, 'rt-old');
    const postSpy = vi.spyOn(axios, 'post').mockResolvedValueOnce({
      data: { success: true, data: { accessToken: 'jwt-new', refreshToken: 'rt-new' } },
    });
    const adapterSpy = vi.fn(async (cfg: any) => ({
      data: { ok: true },
      status: 200,
      statusText: 'OK',
      headers: {},
      config: cfg,
    }));
    const prevAdapter = apiClient.defaults.adapter;
    apiClient.defaults.adapter = adapterSpy as any;

    try {
      const resRejected = (apiClient.interceptors.response as any).handlers[0].rejected;
      const retried = await resRejected({
        config: { url: '/users/me', method: 'get', headers: {} },
        response: { status: 401, data: { message: 'Expired' } },
      });

      expect(postSpy).toHaveBeenCalledOnce();
      expect(retried.data).toEqual({ ok: true });
      expect(await storage.getItem(AppConfig.STORAGE_KEYS.AUTH_TOKEN)).toBe('jwt-new');
      expect(await storage.getItem(AppConfig.STORAGE_KEYS.REFRESH_TOKEN)).toBe('rt-new');
    } finally {
      apiClient.defaults.adapter = prevAdapter;
    }
  });

  it('clears stored tokens when 401 refresh fails', async () => {
    await storage.setItem(AppConfig.STORAGE_KEYS.AUTH_TOKEN, 'jwt-expired');
    await storage.setItem(AppConfig.STORAGE_KEYS.REFRESH_TOKEN, 'rt-bad');
    vi.spyOn(axios, 'post').mockRejectedValueOnce(new Error('Invalid refresh'));

    const resRejected = (apiClient.interceptors.response as any).handlers[0].rejected;
    await expect(
      resRejected({
        config: { url: '/users/me', method: 'get', headers: {} },
        response: { status: 401, data: { message: 'Unauthorized' } },
      }),
    ).rejects.toThrow('Unauthorized');

    expect(await storage.getItem(AppConfig.STORAGE_KEYS.AUTH_TOKEN)).toBeNull();
    expect(await storage.getItem(AppConfig.STORAGE_KEYS.REFRESH_TOKEN)).toBeNull();
  });

  it('unwraps response.data across apiService get/post/put/patch/delete helpers', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValueOnce({ data: { a: 1 } } as any);
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({ data: { b: 2 } } as any);
    const putSpy = vi.spyOn(apiClient, 'put').mockResolvedValueOnce({ data: { c: 3 } } as any);
    const patchSpy = vi.spyOn(apiClient, 'patch').mockResolvedValueOnce({ data: { d: 4 } } as any);
    const delSpy = vi.spyOn(apiClient, 'delete').mockResolvedValueOnce({ data: { e: 5 } } as any);

    expect(await apiService.get('/g')).toEqual({ a: 1 });
    expect(await apiService.post('/p', { x: 1 })).toEqual({ b: 2 });
    expect(await apiService.put('/u', { x: 2 })).toEqual({ c: 3 });
    expect(await apiService.patch('/pa', { x: 3 })).toEqual({ d: 4 });
    expect(await apiService.delete('/d')).toEqual({ e: 5 });

    expect(getSpy).toHaveBeenCalledWith('/g', undefined);
    expect(postSpy).toHaveBeenCalledWith('/p', { x: 1 }, undefined);
    expect(putSpy).toHaveBeenCalledWith('/u', { x: 2 }, undefined);
    expect(patchSpy).toHaveBeenCalledWith('/pa', { x: 3 }, undefined);
    expect(delSpy).toHaveBeenCalledWith('/d', undefined);
  });
});
