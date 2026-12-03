import { describe, it, expect, vi, beforeEach } from 'vitest';
import { scheduleService, formatDateKey } from '@/services/schedule.service';
import { equipmentService } from '@/services/equipment.service';
import { apiService } from '@/api/client';

describe('scheduleService & equipmentService', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    (scheduleService as any).inMemoryCache = null;
  });

  it('formatDateKey formats Date to YYYY-MM-DD with zero padding', () => {
    expect(formatDateKey(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(formatDateKey(new Date(2026, 11, 3))).toBe('2026-12-03');
  });

  it('registers a new shift and prevents duplicate same-day same-shift registration', async () => {
    const first = await scheduleService.registerShift({
      date: '2026-12-20',
      shiftType: 'night',
      role: 'driver',
      stationId: 'station_tanbinh',
      notes: '  Ready for night standby  ',
    });

    expect(first.success).toBe(true);
    expect(first.shift?.isOvertime).toBe(true);
    expect(first.shift?.notes).toBe('Ready for night standby');

    const dup = await scheduleService.registerShift({
      date: '2026-12-20',
      shiftType: 'night',
      role: 'driver',
      stationId: 'station_tanbinh',
    });

    expect(dup.success).toBe(false);
    expect(dup.message).toContain('đã đăng ký');
  });

  it('batchRegisterShifts creates non-overlapping shifts and skips already registered ones', async () => {
    await scheduleService.registerShift({
      date: '2026-12-21',
      shiftType: 'morning',
      role: 'rescuer',
      stationId: 'station_hiepphuoc',
    });

    const batch = await scheduleService.batchRegisterShifts({
      dates: ['2026-12-21', '2026-12-22'],
      shiftTypes: ['morning', 'afternoon'],
      role: 'rescuer',
      stationId: 'station_hiepphuoc',
    });

    expect(batch.success).toBe(true);
    expect(batch.registeredCount).toBe(3);
    expect(batch.skippedCount).toBe(1);
  });

  it('cancels pending shift with reason but rejects cancelling completed or missing shift', async () => {
    const reg = await scheduleService.registerShift({
      date: '2026-12-25',
      shiftType: 'morning',
      role: 'paramedic',
      stationId: 'station_tantao',
    });

    const cancelled = await scheduleService.cancelShift(reg.shift!.id, 'Sick leave');
    expect(cancelled.success).toBe(true);

    const onDate = await scheduleService.getShiftsByDate('2026-12-25');
    expect(onDate).toHaveLength(0);

    const completedCancel = await scheduleService.cancelShift('shift-mock-1', 'Too late');
    expect(completedCancel.success).toBe(false);

    const missingCancel = await scheduleService.cancelShift('shift-unknown');
    expect(missingCancel.success).toBe(false);
  });

  it('calculateWeeklySummary aggregates hours, approved, pending, and night/24h counts', () => {
    const week = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'];
    const summary = scheduleService.calculateWeeklySummary(
      [
        { id: '1', date: '2026-12-01', shiftType: 'morning', hours: 8, status: 'completed' } as any,
        { id: '2', date: '2026-12-02', shiftType: 'night', hours: 8, status: 'approved' } as any,
        { id: '3', date: '2026-12-03', shiftType: 'full24', hours: 24, status: 'pending' } as any,
        { id: '4', date: '2026-12-04', shiftType: 'morning', hours: 8, status: 'cancelled' } as any,
      ],
      week,
    );

    expect(summary.weekRange).toBe('01/12 - 04/12');
    expect(summary.totalRegisteredHours).toBe(40);
    expect(summary.approvedShiftsCount).toBe(2);
    expect(summary.pendingShiftsCount).toBe(1);
    expect(summary.nightShiftsCount).toBe(2);
  });

  it('equipmentService.listEquipment fetches filtered equipment list', async () => {
    const getSpy = vi.spyOn(apiService, 'get').mockResolvedValueOnce({
      success: true,
      data: [{ id: 'eq-1', name: 'Oxygen Tank', status: 'Available' }],
    } as any);

    const list = await equipmentService.listEquipment({ status: 'Available', category: 'Medical' });
    expect(list).toHaveLength(1);
    expect(getSpy).toHaveBeenCalledWith('/equipment', {
      params: { status: 'Available', category: 'Medical' },
    });
  });

  it('equipmentService.reportBreakdown enforces minimum 5-character trimmed reason boundary', async () => {
    await expect(equipmentService.reportBreakdown('eq-1', '  1234  ')).rejects.toThrow(
      'ít nhất 5 ký tự',
    );

    const putSpy = vi.spyOn(apiService, 'put').mockResolvedValueOnce({
      success: true,
      data: { id: 'eq-1', status: 'Maintenance', statusNote: 'Valve leak' },
    } as any);

    const updated = await equipmentService.reportBreakdown('eq-1', '  Valve leak  ');
    expect(updated.status).toBe('Maintenance');
    expect(putSpy).toHaveBeenCalledWith('/equipment/eq-1/status', {
      status: 'Maintenance',
      note: 'Valve leak',
    });
  });

  it('equipmentService.restoreAvailable resets equipment status to Available with null note', async () => {
    const putSpy = vi.spyOn(apiService, 'put').mockResolvedValueOnce({
      success: true,
      data: { id: 'eq-1', status: 'Available', statusNote: null },
    } as any);

    const restored = await equipmentService.restoreAvailable('eq-1');
    expect(restored.status).toBe('Available');
    expect(putSpy).toHaveBeenCalledWith('/equipment/eq-1/status', {
      status: 'Available',
      note: null,
    });
  });
});
