import { describe, it, expect } from 'vitest';
import { isValidEmail, isValidPhoneNumber } from '@/utils/validators';
import { formatDate, formatCurrency, truncateString } from '@/utils/formatters';
import { getIncidentCategoryKey, resolveIncidentCategory, resolveVehicleMeta } from '@/utils/incidentFleetMeta';
import { applyTranscriptToNote } from '@/hooks/useMobileAudioRecorder';
import {
  formatCitizenAreaAlert,
  getActiveTrackingUnits,
  hasActiveTrafficJamNear,
  isConfirmedDuplicateIncident,
  isTrackingIncidentClosed,
  pickHighlightTrackingUnit,
  resolveAggregateDispatchStatus,
  summarizeDispatchedUnits,
} from '@/utils/citizenTracking';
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

  it('aggregates multi-team / reinforcement tracking status, closest highlight unit, and partial completion correctly', () => {
    const baseTracking: any = {
      incidentId: 'inc-1',
      incidentTitle: 'Cháy xưởng',
      incidentAddress: 'KCN',
      incidentLat: 10.8,
      incidentLng: 106.8,
      incidentStatus: 'InProgress',
      incidentSeverity: 'Level3',
      dispatchStatus: 'EnRoute',
      routeTrajectory: [],
      distanceKm: 5,
      estimatedArrivalMinutes: 10,
      units: [
        {
          assignmentId: 'a1',
          rescueUnitId: 'u1',
          plateNumber: '51A-111.11',
          vehicleLat: 10.81,
          vehicleLng: 106.81,
          routeTrajectory: [],
          distanceKm: 5,
          estimatedArrivalMinutes: 10,
          dispatchStatus: 'EnRoute',
        },
        {
          assignmentId: 'a2',
          rescueUnitId: 'u2',
          plateNumber: '51B-222.22',
          vehicleLat: 10.8,
          vehicleLng: 106.8,
          routeTrajectory: [],
          distanceKm: 0,
          estimatedArrivalMinutes: 0,
          dispatchStatus: 'OnScene',
        },
      ],
    };

    // Reinforcement arrived OnScene before primary -> aggregate status & highlight immediately reflect OnScene
    expect(getActiveTrackingUnits(baseTracking)).toHaveLength(2);
    expect(resolveAggregateDispatchStatus(baseTracking)).toBe('OnScene');
    expect(pickHighlightTrackingUnit(getActiveTrackingUnits(baseTracking))?.plateNumber).toBe('51B-222.22');
    expect(isTrackingIncidentClosed('InProgress', baseTracking)).toBe(false);

    // Primary completes while reinforcement is still EnRoute -> incident NOT closed yet, shifts cleanly to reinforcement
    const afterPrimaryDone = {
      ...baseTracking,
      dispatchStatus: 'Completed',
      units: [
        { ...baseTracking.units[0], dispatchStatus: 'Completed' },
        { ...baseTracking.units[1], dispatchStatus: 'EnRoute', estimatedArrivalMinutes: 4, distanceKm: 1.8 },
      ],
    };
    expect(isTrackingIncidentClosed('InProgress', afterPrimaryDone)).toBe(false);
    expect(getActiveTrackingUnits(afterPrimaryDone).map((u) => u.plateNumber)).toEqual(['51B-222.22']);
    expect(resolveAggregateDispatchStatus(afterPrimaryDone)).toBe('EnRoute');

    // PendingDispatch with no accepted units returns empty activeUnits (never fakes a unit)
    expect(
      getActiveTrackingUnits({ ...baseTracking, dispatchStatus: 'PendingDispatch', units: [] })
    ).toEqual([]);

    // Incident closes only when incidentStatus is Completed/Cancelled
    expect(isTrackingIncidentClosed('Completed', afterPrimaryDone)).toBe(true);

    // Summary tracks partial completion accurately
    expect(
      summarizeDispatchedUnits([
        { plateNumber: '51A-111.11', unitType: 'FireTruck', status: 'Completed' },
        { plateNumber: '51B-222.22', unitType: 'Ambulance', status: 'OnScene' },
      ])
    ).toEqual({ total: 2, completedCount: 1, activeCount: 1, onSceneCount: 1 });
  });

  it('recognizes confirmed duplicate incidents only after Operator confirmation (Cancelled + Duplicate)', () => {
    expect(isConfirmedDuplicateIncident('Cancelled', 'Duplicate', 'parent-1')).toBe(true);
    expect(isConfirmedDuplicateIncident('Cancelled', 1, 'parent-1')).toBe(true);
    expect(isConfirmedDuplicateIncident('Cancelled', 'Trùng với sự cố khác', 'parent-1')).toBe(true);
    expect(isConfirmedDuplicateIncident('Linked', null, 'parent-1')).toBe(false);
    expect(isConfirmedDuplicateIncident('Cancelled', 'FalseAlarm', 'parent-1')).toBe(false);
    expect(isConfirmedDuplicateIncident('Cancelled', 'Duplicate', null)).toBe(false);
  });

  it('formats citizen area alerts and attaches traffic advisory only when Operator confirmed an active traffic jam', () => {
    const fireNoJam = formatCitizenAreaAlert({
      eventType: 'FireExplosion',
      area: 'Đường D1, Khu Công nghệ cao',
      lang: 'vi',
      hasTrafficJam: false,
    });
    expect(fireNoJam.category).toBe('fire');
    expect(fireNoJam.title).toBe('Cảnh báo hỏa hoạn');
    expect(fireNoJam.headline).toBe('Có hỏa hoạn tại Đường D1, Khu Công nghệ cao.');
    expect(fireNoJam.trafficAdvisory).toBeNull();
    expect(fireNoJam.mapTrafficNote).toBeNull();
    expect(fireNoJam.fullPushBody).toBe('Có hỏa hoạn tại Đường D1, Khu Công nghệ cao.');

    const accWithJam = formatCitizenAreaAlert({
      eventType: 'TrafficAccident',
      rawMessage: 'Có sự cố tại Ngã tư Thủ Đức.',
      lang: 'vi',
      hasTrafficJam: true,
    });
    expect(accWithJam.category).toBe('accident');
    expect(accWithJam.title).toBe('Cảnh báo tai nạn giao thông');
    expect(accWithJam.headline).toBe('Có tai nạn giao thông tại Ngã tư Thủ Đức.');
    expect(accWithJam.trafficAdvisory).toContain('ùn tắc');
    expect(accWithJam.mapTrafficNote).toContain('ùn tắc');
    expect(accWithJam.fullPushBody).toContain('ùn tắc');

    const accEn = formatCitizenAreaAlert({
      eventType: 'TrafficAccident',
      area: 'D1 Street, SHTP',
      lang: 'en',
      hasTrafficJam: true,
    });
    expect(accEn.headline).toBe('Traffic accident reported at D1 Street, SHTP.');
    expect(accEn.mapTrafficNote).toContain('congestion');

    expect(
      hasActiveTrafficJamNear(
        { id: 'inc-1', latitude: 10.8441, longitude: 106.8089 },
        [{ id: 'h1', latitude: 10.8445, longitude: 106.8091, isActive: true, status: 'Active' }]
      )
    ).toBe(true);
    expect(
      hasActiveTrafficJamNear(
        { id: 'inc-1', latitude: 10.8441, longitude: 106.8089 },
        [{ id: 'h2', latitude: 10.8445, longitude: 106.8091, isActive: false, status: 'Resolved' }]
      )
    ).toBe(false);
    expect(
      hasActiveTrafficJamNear(
        { id: 'inc-1', latitude: 10.8441, longitude: 106.8089 },
        [{ id: 'h3', latitude: 10.9, longitude: 106.9, isActive: true, status: 'Active' }]
      )
    ).toBe(false);
  });
});
