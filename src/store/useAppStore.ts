import { create } from 'zustand';
import { NativeModules, TurboModuleRegistry } from 'react-native';
import { User, UserRole, DEMO_CITIZEN_USER, DEMO_STAFF_USER } from '../types/models';
import { UserDto } from '../types/auth';
import { storage } from '../services/storage';
import { AppConfig } from '../constants/config';
import { authService } from '../services/auth.service';
import { setInMemoryAuthToken } from '../api/client';
import { mobileIncidentHub, mobileTrackingHub } from '../services/signalr.service';

export const mapBackendUser = (dto: UserDto): User => {
  const roleStr = (dto.role || '').toString().toLowerCase();
  // SRS FR-AD-01, FR-CIT-01: Mobile chỉ dành cho Citizen và RescueStaff.
  // Operator / Admin không được map thành staff trên mobile để tránh lỗi 403 do không thuộc trạm.
  const isStaff =
    dto.role === 'RescueStaff' ||
    roleStr === 'rescuestaff' ||
    roleStr === 'staff' ||
    roleStr.includes('cuuho');

  return {
    id: dto.id,
    email: dto.email,
    name: dto.fullName,
    role: isStaff ? 'staff' : 'citizen',
    phone: dto.phoneNumber || undefined,
    avatarUrl: dto.avatarUrl || undefined,
    staffId: isStaff ? (dto.stationName ? `ST-${dto.role}` : 'ST-RESCUE') : undefined,
    teamName: isStaff ? dto.stationName || 'Đội Cứu Hộ Khẩn Cấp' : undefined,
    stationId: dto.stationId || undefined,
    stationName: dto.stationName || undefined,
  };
};

interface AppState {
  // Theme state
  theme: 'light' | 'dark';
  setTheme: (theme: 'light' | 'dark') => void;

  // Auth & Role state
  user: User | null;
  token: string | null;
  refreshToken: string | null;
  isAuthenticated: boolean;
  isLoadingAuth: boolean;
  initAuth: () => Promise<void>;
  setAuth: (user: User, token: string, refreshToken?: string, rememberMe?: boolean) => Promise<void>;
  updateUser: (patch: Partial<User>) => void;
  setUserRole: (role: UserRole) => void;
  switchDemoRole: (role: UserRole) => void;
  logout: () => Promise<void>;
}

export const useAppStore = create<AppState>((set, get) => ({
  theme: 'light',
  setTheme: (theme) => set({ theme }),

  user: null,
  token: null,
  refreshToken: null,
  isAuthenticated: false,
  isLoadingAuth: true,

  initAuth: async () => {
    try {
      const rememberFlag = await storage.getItem<string>(AppConfig.STORAGE_KEYS.REMEMBER_ME);
      if (rememberFlag === '0') {
        setInMemoryAuthToken(null);
        await Promise.all([
          storage.removeItem(AppConfig.STORAGE_KEYS.AUTH_TOKEN),
          storage.removeItem(AppConfig.STORAGE_KEYS.REFRESH_TOKEN),
          storage.removeItem(AppConfig.STORAGE_KEYS.USER_INFO),
          storage.removeItem('MY_REPORTED_INCIDENTS_CACHE'),
          storage.removeItem('MY_REPORTED_INCIDENT_IDS'),
          storage.removeItem('CANCELLED_INCIDENT_IDS'),
        ]);
        set({ isLoadingAuth: false });
        return;
      }

      const [token, refreshToken, user] = await Promise.all([
        storage.getItem<string>(AppConfig.STORAGE_KEYS.AUTH_TOKEN),
        storage.getItem<string>(AppConfig.STORAGE_KEYS.REFRESH_TOKEN),
        storage.getItem<User>(AppConfig.STORAGE_KEYS.USER_INFO),
      ]);

      if (token && user) {
        setInMemoryAuthToken(token);
        set({
          token,
          refreshToken,
          user,
          isAuthenticated: true,
          isLoadingAuth: false,
        });
        return;
      }

      // Chưa đăng nhập: dọn sạch cache báo cáo của phiên cũ để khách không thấy nhầm báo cáo cũ
      setInMemoryAuthToken(null);
      await Promise.all([
        storage.removeItem('MY_REPORTED_INCIDENTS_CACHE'),
        storage.removeItem('MY_REPORTED_INCIDENT_IDS'),
        storage.removeItem('CANCELLED_INCIDENT_IDS'),
      ]);
    } catch {
      // Ignore token read error on bootstrap
    }
    set({ isLoadingAuth: false });
  },

  setAuth: async (user, token, refreshToken, rememberMe = true) => {
    const prev = get();
    const switchedAccount = Boolean(prev.user?.id && prev.user.id !== user.id);
    if (prev.token !== token || prev.user?.id !== user.id) {
      mobileIncidentHub.stop();
      mobileTrackingHub.stop();
    }
    // Cập nhật token trong RAM & Zustand trước để UI + API dùng ngay không chờ ghi đĩa AsyncStorage
    setInMemoryAuthToken(token);
    set({ user, token, refreshToken: refreshToken || null, isAuthenticated: true });
    try {
      await Promise.all([
        storage.setItem(AppConfig.STORAGE_KEYS.REMEMBER_ME, rememberMe ? '1' : '0'),
        storage.setItem(AppConfig.STORAGE_KEYS.AUTH_TOKEN, token),
        storage.setItem(AppConfig.STORAGE_KEYS.USER_INFO, user),
        refreshToken
          ? storage.setItem(AppConfig.STORAGE_KEYS.REFRESH_TOKEN, refreshToken)
          : storage.removeItem(AppConfig.STORAGE_KEYS.REFRESH_TOKEN),
        !rememberMe ? storage.removeItem(AppConfig.STORAGE_KEYS.REMEMBERED_ACCOUNT) : Promise.resolve(),
        switchedAccount ? storage.removeItem('MY_REPORTED_INCIDENTS_CACHE') : Promise.resolve(),
        switchedAccount ? storage.removeItem('MY_REPORTED_INCIDENT_IDS') : Promise.resolve(),
        switchedAccount ? storage.removeItem('CANCELLED_INCIDENT_IDS') : Promise.resolve(),
      ]);
    } catch {
      // Ignore storage persistence failure
    }
  },

  updateUser: (patch) => {
    const current = get().user;
    if (!current) return;
    let hasChanged = false;
    for (const key of Object.keys(patch) as (keyof User)[]) {
      if (current[key] !== patch[key]) {
        hasChanged = true;
        break;
      }
    }
    if (!hasChanged) return;
    const updated = { ...current, ...patch };
    set({ user: updated });
    storage.setItem(AppConfig.STORAGE_KEYS.USER_INFO, updated).catch(() => { });
  },

  setUserRole: (role) =>
    set((state) => ({
      user: state.user
        ? { ...state.user, role }
        : role === 'staff'
          ? DEMO_STAFF_USER
          : DEMO_CITIZEN_USER,
    })),

  switchDemoRole: (role) =>
    set({
      user: role === 'staff' ? DEMO_STAFF_USER : DEMO_CITIZEN_USER,
      token: 'demo-token-' + role,
      refreshToken: null,
      isAuthenticated: true,
    }),

  logout: async () => {
    const currentRefresh = get().refreshToken;
    const currentUser = get().user;
    mobileIncidentHub.stop();
    mobileTrackingHub.stop();
    setInMemoryAuthToken(null);
    set({ user: null, token: null, refreshToken: null, isAuthenticated: false });
    try {
      await Promise.all([
        storage.removeItem(AppConfig.STORAGE_KEYS.AUTH_TOKEN),
        storage.removeItem(AppConfig.STORAGE_KEYS.REFRESH_TOKEN),
        storage.removeItem(AppConfig.STORAGE_KEYS.USER_INFO),
        storage.removeItem('@emergency_user_profile'),
        storage.removeItem('MY_REPORTED_INCIDENTS_CACHE'),
        storage.removeItem('MY_REPORTED_INCIDENT_IDS'),
        storage.removeItem('CANCELLED_INCIDENT_IDS'),
        storage.removeItem('LAST_SOS_REPORTED_AT'),
        currentUser?.id ? storage.removeItem(`LAST_SOS_REPORTED_AT_${currentUser.id}`) : Promise.resolve(),
        currentRefresh ? authService.logout(currentRefresh) : Promise.resolve(),
        Promise.resolve().then(async () => {
          if (!TurboModuleRegistry?.get?.('RNGoogleSignin') && !NativeModules?.RNGoogleSignin) {
            return;
          }
          try {
            // eslint-disable-next-line @typescript-eslint/no-var-requires
            const { GoogleSignin } = require('@react-native-google-signin/google-signin');
            await GoogleSignin.signOut();
          } catch {
            // Ignore when running on Expo Go or without active Google session
          }
        }),
      ]);
    } catch {
      // Ignore error during cleanup
    }
  },
}));
