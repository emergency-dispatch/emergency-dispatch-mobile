import { describe, it, expect } from 'vitest';
import { isValidEmail, isValidPhoneNumber } from '@/utils/validators';
import { formatDate, formatCurrency, truncateString } from '@/utils/formatters';
import { getIncidentCategoryKey, resolveIncidentCategory, resolveVehicleMeta } from '@/utils/incidentFleetMeta';
import { applyTranscriptToNote } from '@/hooks/useMobileAudioRecorder';
import {
  validateDobAge18,
  mapGenderToBackend,
  mapGenderFromBackend,
  mapDateOfBirthToBackend,
} from '@/types/user';

describe('Mobile pure utils, fleet meta, DOB validation & audio transcript merge', () => {
  it('validates standard emails and rejects malformed email strings', () => {
    expect(isValidEmail('citizen@shtp.vn')).toBe(true);
    expect(isValidEmail('user.name+1@fpt.edu.vn')).toBe(true);
    expect(isValidEmail('missing-at.vn')).toBe(false);
    expect(isValidEmail('bad @mail.com')).toBe(false);
    expect(isValidEmail('')).toBe(false);
  });

  it('validates 10-digit Vietnamese mobile phone numbers and rejects invalid prefixes/lengths', () => {
    expect(isValidPhoneNumber('0912345678')).toBe(true);
    expect(isValidPhoneNumber('0387654321')).toBe(true);
    expect(isValidPhoneNumber('0561234567')).toBe(true);
    expect(isValidPhoneNumber('0212345678')).toBe(false);
    expect(isValidPhoneNumber('091234567')).toBe(false);
    expect(isValidPhoneNumber('09123456789')).toBe(false);
  });

  it('formats dates, VND currency, and truncates long strings cleanly', () => {
    expect(formatDate('2026-12-03T00:00:00Z')).toMatch(/03.*12.*2026/);
    expect(formatCurrency(150000)).toContain('150');
    expect(truncateString('Hello World', 5)).toBe('Hello...');
    expect(truncateString('Short', 10)).toBe('Short');
    expect(truncateString('', 5)).toBe('');
  });

  it('classifies incident category from explicit eventType or Vietnamese/English keywords', () => {
    expect(getIncidentCategoryKey('FireExplosion', 'Anything')).toBe('fire');
    expect(getIncidentCategoryKey('TrafficAccident', 'Anything')).toBe('accident');
    expect(getIncidentCategoryKey('Other', 'Anything')).toBe('other');
    expect(resolveIncidentCategory(null, 'Cháy kho hóa chất').labelEn).toBe('Fire & Explosion');
    expect(resolveIncidentCategory(null, 'Va chạm liên hoàn').category).toBe('accident');
    expect(resolveIncidentCategory(null, 'Ngập sâu khu B').category).toBe('other');
    expect(resolveIncidentCategory(null, 'Tín hiệu SOS').category).toBe('unknown');
  });

  it('resolves rescue vehicle metadata (Boat, Ambulance, Ladder, FireTruck, Police, HeavyRescue)', () => {
    expect(resolveVehicleMeta('RescueBoat').code).toBe('RescueBoat');
    expect(resolveVehicleMeta('Xe cấp cứu 115').code).toBe('Ambulance');
    expect(resolveVehicleMeta('Xe thang cứu hộ').code).toBe('LadderTruck');
    expect(resolveVehicleMeta('Xe PCCC').code).toBe('FireTruck');
    expect(resolveVehicleMeta('Xe tuần tra').code).toBe('PolicePatrol');
    expect(resolveVehicleMeta('Unknown Unit').code).toBe('HeavyRescueVehicle');
  });

  it('applyTranscriptToNote merges incremental speech-to-text into single description without duplication (TC_SOS_007)', () => {
    expect(applyTranscriptToNote('', '', 'Cháy lớn tại cổng B')).toBe('Cháy lớn tại cổng B');
    expect(applyTranscriptToNote('Cháy lớn', 'Cháy lớn', 'Cháy lớn tại cổng B')).toBe('Cháy lớn tại cổng B');
    expect(applyTranscriptToNote('Ghi chú tay Cháy', 'Cháy', 'Cháy nhà xưởng')).toBe('Ghi chú tay Cháy nhà xưởng');
    expect(applyTranscriptToNote('Ghi chú sẵn', '', 'Có 2 người kẹt')).toBe('Ghi chú sẵn Có 2 người kẹt');
    expect(applyTranscriptToNote('Giữ nguyên', 'abc', '   ')).toBe('Giữ nguyên');
  });

  it('validateDobAge18 enforces DD/MM/YYYY format, leap-year calendar days, and age >= 18 boundary', () => {
    expect(validateDobAge18('14/01/2004').isValid).toBe(true);
    expect(validateDobAge18('').isValid).toBe(false);
    expect(validateDobAge18('2004-01-14').isValid).toBe(false);
    expect(validateDobAge18('30/02/2000').isValid).toBe(false);
    expect(validateDobAge18('01/01/2020').isValid).toBe(false);
    expect(validateDobAge18('01/01/1890').isValid).toBe(false);
  });

  it('maps gender and DD/MM/YYYY date of birth bidirectionally with backend DTOs', () => {
    expect(mapGenderToBackend('Nam')).toBe('Male');
    expect(mapGenderToBackend('Nữ')).toBe('Female');
    expect(mapGenderToBackend('Khác')).toBe('Other');
    expect(mapGenderToBackend(null)).toBeNull();

    expect(mapGenderFromBackend('Male')).toBe('Nam');
    expect(mapGenderFromBackend(1)).toBe('Nữ');
    expect(mapGenderFromBackend('other')).toBe('Khác');
    expect(mapGenderFromBackend(undefined)).toBeUndefined();

    expect(mapDateOfBirthToBackend('3/12/2000')).toBe('2000-12-03T00:00:00.000Z');
    expect(mapDateOfBirthToBackend('')).toBeNull();
  });
});
