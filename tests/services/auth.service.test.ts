import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Alert } from 'react-native';
import { authService } from '@/services/auth.service';
import { apiService } from '@/api/client';
import { requireSosAuth } from '@/utils/sosAuth';
import i18n from '@/i18n';

describe('authService & requireSosAuth', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await i18n.changeLanguage('vi');
  });

  it('logs in and returns AuthResponseDto on success', async () => {
    const authData = {
      accessToken: 'tok-1',
      refreshToken: 'ref-1',
      user: { id: 'u1', email: 'cit@test.vn', fullName: 'Citizen A', role: 'Citizen' },
    };
    vi.spyOn(apiService, 'post').mockResolvedValueOnce({ success: true, data: authData } as any);

    const res = await authService.login({ email: 'cit@test.vn', password: 'Secret123!' });
    expect(res).toEqual(authData);
  });

  it('throws server or localized fallback error when login fails', async () => {
    vi.spyOn(apiService, 'post').mockResolvedValueOnce({ success: false, message: 'Sai mật khẩu' } as any);
    await expect(authService.login({ email: 'a@b.vn', password: 'bad' })).rejects.toThrow('Sai mật khẩu');

    await i18n.changeLanguage('en');
    vi.spyOn(apiService, 'post').mockResolvedValueOnce({ success: false } as any);
    await expect(authService.login({ email: 'a@b.vn', password: 'bad' })).rejects.toThrow('Sign in failed');
  });

  it('registers a citizen account and rejects unsuccessful registration', async () => {
    const userDto = { id: 'u2', email: 'new@test.vn', fullName: 'New Citizen', role: 'Citizen' };
    vi.spyOn(apiService, 'post').mockResolvedValueOnce({ success: true, data: userDto } as any);
    const created = await authService.register({
      fullName: 'New Citizen',
      email: 'new@test.vn',
      password: 'Password1!',
      phoneNumber: '0912345678',
    });
    expect(created).toEqual(userDto);

    vi.spyOn(apiService, 'post').mockResolvedValueOnce({ success: false, message: 'Email đã tồn tại' } as any);
    await expect(
      authService.register({ fullName: 'X', email: 'new@test.vn', password: 'Password1!' }),
    ).rejects.toThrow('Email đã tồn tại');
  });

  it('verifies email OTP and resends verification code', async () => {
    vi.spyOn(apiService, 'post')
      .mockResolvedValueOnce({ success: true, message: 'Đã xác thực' } as any)
      .mockResolvedValueOnce({ success: true } as any);

    expect(await authService.verifyEmail({ email: 'a@b.vn', token: '123456' })).toBe(true);
    expect(await authService.resendVerification({ email: 'a@b.vn' })).toBe(true);
  });

  it('rejects invalid OTP on verifyEmail', async () => {
    vi.spyOn(apiService, 'post').mockResolvedValueOnce({ success: false, message: 'OTP hết hạn' } as any);
    await expect(authService.verifyEmail({ email: 'a@b.vn', token: '000000' })).rejects.toThrow('OTP hết hạn');
  });

  it('handles forgotPassword, resetPassword, and changePassword flows', async () => {
    vi.spyOn(apiService, 'post')
      .mockResolvedValueOnce({ success: true, message: 'Đã gửi mã đặt lại' } as any)
      .mockResolvedValueOnce({ success: true, message: 'Đặt lại thành công' } as any)
      .mockResolvedValueOnce({ success: true, message: 'Đổi mật khẩu OK' } as any);

    expect(await authService.forgotPassword({ email: 'a@b.vn' })).toBe(true);
    expect(
      await authService.resetPassword({
        email: 'a@b.vn',
        token: '123456',
        newPassword: 'NewPassword1!',
        confirmPassword: 'NewPassword1!',
      }),
    ).toBe(true);
    expect(
      await authService.changePassword({ currentPassword: 'Old1!', newPassword: 'NewPassword1!' }),
    ).toBe(true);
  });

  it('authenticates via Google ID token and ignores logout network errors', async () => {
    const authData = { accessToken: 'g-tok', refreshToken: 'g-ref', user: { id: 'g1', role: 'Citizen' } };
    vi.spyOn(apiService, 'post')
      .mockResolvedValueOnce({ success: true, data: authData } as any)
      .mockRejectedValueOnce(new Error('Offline'));

    expect(await authService.googleLogin({ idToken: 'google-id-token' })).toEqual(authData);
    await expect(authService.logout('g-ref')).resolves.toBeUndefined();
  });

  it('requireSosAuth allows authenticated users and prompts login redirect for guests', () => {
    const navigate = vi.fn();
    const t = ((_: string, fallback?: string) => fallback || '') as any;

    expect(requireSosAuth(true, { navigate }, t)).toBe(true);
    expect(Alert.alert).not.toHaveBeenCalled();

    expect(requireSosAuth(false, { navigate }, t)).toBe(false);
    expect(Alert.alert).toHaveBeenCalledOnce();
    const buttons = vi.mocked(Alert.alert).mock.calls[0][2] as any[];
    buttons[1].onPress();
    expect(navigate).toHaveBeenCalledWith('Auth', { screen: 'Login' });
  });
});
