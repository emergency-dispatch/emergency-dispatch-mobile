import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useAppStore, mapBackendUser } from '@/store/useAppStore';
import { useLocationStore } from '@/store/useLocationStore';
import { useNotificationStore, notify } from '@/store/useNotificationStore';
import { useProfileStore, INITIAL_PROFILE } from '@/store/useProfileStore';
import { storage } from '@/services/storage';
import { AppConfig } from '@/constants/config';
import { authService } from '@/services/auth.service';
import { locationService } from '@/services/location.service';
import { userService } from '@/services/user.service';
import i18n from '@/i18n';

describe('Zustand stores (App, Location, Notification, Profile)', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await i18n.changeLanguage('vi');
    useAppStore.setState({
      theme: 'light',
      user: null,
      token: null,
      refreshToken: null,
      isAuthenticated: false,
      isLoadingAuth: true,
    });
    useLocationStore.setState({
      coords: { latitude: 10.776889, longitude: 106.700806 },
      address: 'Đang xác định vị trí...',
      isCustomLocation: false,
      isFetchingLocation: false,
      hasLoadedInitialLocation: false,
    });
    useNotificationStore.setState({ visible: false, options: { title: '', type: 'info' } });
    useProfileStore.setState({ profile: INITIAL_PROFILE, isLoading: false });
  });

  it('mapBackendUser maps RescueStaff to staff and keeps Operator/Admin/Citizen as citizen on Mobile', () => {
    const staff = mapBackendUser({
      id: 's1',
      email: 'staff@shtp.vn',
      fullName: 'Nguyen Van A',
      role: 'RescueStaff',
      stationId: 'st-1',
      stationName: 'Trạm SHTP',
    } as any);
    expect(staff.role).toBe('staff');
    expect(staff.stationId).toBe('st-1');

    const op = mapBackendUser({
      id: 'o1',
      email: 'op@shtp.vn',
      fullName: 'Operator',
      role: 'Operator',
    } as any);
    expect(op.role).toBe('citizen');
  });

  it('setAuth persists session and initAuth restores it when rememberMe is enabled', async () => {
    const user = { id: 'u1', email: 'c@test.vn', name: 'Citizen 1', role: 'citizen' as const };
    await useAppStore.getState().setAuth(user, 'tok-abc', 'ref-xyz', true);

    expect(useAppStore.getState().isAuthenticated).toBe(true);
    useAppStore.setState({ user: null, token: null, refreshToken: null, isAuthenticated: false, isLoadingAuth: true });

    await useAppStore.getState().initAuth();
    expect(useAppStore.getState().isAuthenticated).toBe(true);
    expect(useAppStore.getState().token).toBe('tok-abc');
    expect(useAppStore.getState().user?.email).toBe('c@test.vn');
  });

  it('initAuth clears stored tokens and stale cached reports when REMEMBER_ME flag is "0" or unauthenticated', async () => {
    await storage.setItem(AppConfig.STORAGE_KEYS.REMEMBER_ME, '0');
    await storage.setItem(AppConfig.STORAGE_KEYS.AUTH_TOKEN, 'stale-tok');
    await storage.setItem('MY_REPORTED_INCIDENTS_CACHE', [{ id: 'old-inc' }]);
    await storage.setItem('MY_REPORTED_INCIDENT_IDS', ['old-inc']);

    await useAppStore.getState().initAuth();
    expect(useAppStore.getState().isAuthenticated).toBe(false);
    expect(await storage.getItem(AppConfig.STORAGE_KEYS.AUTH_TOKEN)).toBeNull();
    expect(await storage.getItem('MY_REPORTED_INCIDENTS_CACHE')).toBeNull();
    expect(await storage.getItem('MY_REPORTED_INCIDENT_IDS')).toBeNull();
  });

  it('logout clears auth state, cached incident storage, and revokes refresh token', async () => {
    const logoutSpy = vi.spyOn(authService, 'logout').mockResolvedValueOnce(undefined);
    await useAppStore
      .getState()
      .setAuth({ id: 'u9', email: 'u9@test.vn', name: 'U9', role: 'citizen' }, 'tok-9', 'ref-9', true);
    await storage.setItem('LAST_SOS_REPORTED_AT_u9', 12345);
    await storage.setItem('MY_REPORTED_INCIDENTS_CACHE', [{ id: 'inc-9' }]);
    await storage.setItem('MY_REPORTED_INCIDENT_IDS', ['inc-9']);

    await useAppStore.getState().logout();
    expect(useAppStore.getState().isAuthenticated).toBe(false);
    expect(useAppStore.getState().user).toBeNull();
    expect(logoutSpy).toHaveBeenCalledWith('ref-9');
    expect(await storage.getItem('LAST_SOS_REPORTED_AT_u9')).toBeNull();
    expect(await storage.getItem('MY_REPORTED_INCIDENTS_CACHE')).toBeNull();
    expect(await storage.getItem('MY_REPORTED_INCIDENT_IDS')).toBeNull();
  });

  it('useLocationStore caches custom pinned location and resets to live GPS on resetToGps', async () => {
    useLocationStore.getState().setLocation(10.85, 106.82, 'Pinned Factory Gate', true);
    const cached = await useLocationStore.getState().refreshLocation(false);
    expect(cached.address).toBe('Pinned Factory Gate');

    vi.spyOn(locationService, 'getCurrentLocation').mockResolvedValueOnce({
      latitude: 10.8415,
      longitude: 106.8098,
      address: 'GPS Live Address',
    });

    const reset = await useLocationStore.getState().resetToGps();
    expect(reset.address).toBe('GPS Live Address');
    expect(useLocationStore.getState().isCustomLocation).toBe(false);
  });

  it('notify helper updates useNotificationStore with localized confirm/cancel button labels', async () => {
    notify.success('Thành công', 'Đã gửi SOS');
    expect(useNotificationStore.getState().visible).toBe(true);
    expect(useNotificationStore.getState().options.confirmText).toBe('Đã Hiểu');

    await i18n.changeLanguage('en');
    notify.confirm({ title: 'Cancel SOS?', message: 'Sure?' });
    expect(useNotificationStore.getState().options.confirmText).toBe('Confirm');
    expect(useNotificationStore.getState().options.cancelText).toBe('Cancel');
    expect(useNotificationStore.getState().options.singleButton).toBe(false);

    notify.hide();
    expect(useNotificationStore.getState().visible).toBe(false);
  });

  it('useProfileStore cleans legacy dummy profile and syncs remote profile when authenticated', async () => {
    await storage.setItem('@emergency_user_profile', { ...INITIAL_PROFILE, id: 'usr_rescue_9981' });
    await storage.setItem(AppConfig.STORAGE_KEYS.AUTH_TOKEN, 'real-jwt-token');
    vi.spyOn(userService, 'getProfile').mockResolvedValueOnce({
      id: 'u-real',
      fullName: 'Tran Minh',
      email: 'minh@test.vn',
      phoneNumber: '0912345678',
      role: 'Citizen',
      status: 'Active',
      isEmailVerified: true,
      gender: 'Male',
      dateOfBirth: '2000-05-15T00:00:00.000Z',
      createdAt: '2026-01-01T00:00:00Z',
    });

    await useProfileStore.getState().loadProfile();
    const loaded = useProfileStore.getState().profile;
    expect(loaded.id).toBe('u-real');
    expect(loaded.fullName).toBe('Tran Minh');
    expect(loaded.gender).toBe('Nam');
    expect(loaded.dateOfBirth).toBe('15/05/2000');
  });
});
