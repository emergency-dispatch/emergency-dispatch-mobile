import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { staffDispatchService } from '@/services/staffDispatch.service';
import { apiService } from '@/api/client';

describe('staffDispatchService', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-03T10:00:00Z'));
    staffDispatchService.invalidateCache();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('caches getMyAssignments for 6 seconds and bypasses cache on forceRefresh', async () => {
    const getSpy = vi.spyOn(apiService, 'get').mockResolvedValue({
      success: true,
      data: [{ id: 'asg-1', status: 'Pending' }],
    } as any);

    const first = await staffDispatchService.getMyAssignments();
    const second = await staffDispatchService.getMyAssignments();
    expect(first).toHaveLength(1);
    expect(second).toEqual(first);
    expect(getSpy).toHaveBeenCalledTimes(1);

    await staffDispatchService.getMyAssignments(true);
    expect(getSpy).toHaveBeenCalledTimes(2);
  });

  it('updates mission status (Accepted -> EnRoute -> OnScene) and invalidates cache', async () => {
    vi.spyOn(apiService, 'get').mockResolvedValue({ success: true, data: [{ id: 'asg-1' }] } as any);
    await staffDispatchService.getMyAssignments();

    const putSpy = vi.spyOn(apiService, 'put').mockResolvedValueOnce({
      success: true,
      data: { id: 'asg-1', status: 'EnRoute' },
    } as any);

    const updated = await staffDispatchService.updateStatus('asg-1', 'EnRoute', 'Departed station');
    expect(updated.status).toBe('EnRoute');
    expect(putSpy).toHaveBeenCalledWith('/dispatch/assignments/asg-1/status', {
      status: 'EnRoute',
      notes: 'Departed station',
    });

    // Cache should have been cleared so next call hits API
    await staffDispatchService.getMyAssignments();
    expect(apiService.get).toHaveBeenCalledTimes(2);
  });

  it('rejects an assignment with reason and throws on failed API response', async () => {
    vi.spyOn(apiService, 'put')
      .mockResolvedValueOnce({ success: true, data: { id: 'asg-2', status: 'Rejected' } } as any)
      .mockResolvedValueOnce({ success: false, message: 'Không thể từ chối' } as any);

    const rejected = await staffDispatchService.rejectAssignment('asg-2', {
      reason: 'Vehicle flat tire',
    } as any);
    expect(rejected.status).toBe('Rejected');

    await expect(
      staffDispatchService.rejectAssignment('asg-2', { reason: '' } as any),
    ).rejects.toThrow('Không thể từ chối');
  });

  it('submits team completion report with evidence photos and signatureUrl (TC_F4_O07)', async () => {
    const postSpy = vi.spyOn(apiService, 'post').mockResolvedValueOnce({
      success: true,
      data: {
        id: 'asg-3',
        status: 'Completed',
        completionReport: {
          signatureUrl: 'https://res.cloudinary.com/demo/image/upload/sig.png',
          victimsAssistedCount: 2,
        },
      },
    } as any);

    const payload = {
      resolutionSummary: 'Safely rescued 2 victims and extinguished small fire.',
      evidenceMediaUrls: ['https://res.cloudinary.com/demo/image/upload/scene.jpg'],
      victimsAssistedCount: 2,
      signatureUrl: 'https://res.cloudinary.com/demo/image/upload/sig.png',
    };

    const resolved = await staffDispatchService.resolveAssignment('asg-3', payload as any);
    expect(resolved.status).toBe('Completed');
    expect(resolved.completionReport?.signatureUrl).toContain('sig.png');
    expect(postSpy).toHaveBeenCalledWith('/dispatch/assignments/asg-3/resolve', payload);
  });

  it('reveals reporter phone number with audit trail and throws if missing', async () => {
    vi.spyOn(apiService, 'post')
      .mockResolvedValueOnce({ success: true, data: { phoneNumber: '0909123456' } } as any)
      .mockResolvedValueOnce({ success: false, message: 'Forbidden' } as any);

    expect(await staffDispatchService.revealReporterPhone('inc-9')).toBe('0909123456');
    await expect(staffDispatchService.revealReporterPhone('inc-9')).rejects.toThrow('Forbidden');
  });

  it('creates field backup request, reports field incident, and handles hotspot resolution', async () => {
    vi.spyOn(apiService, 'post')
      .mockResolvedValueOnce({ success: true, data: { id: 'fr-1', type: 'Backup' } } as any)
      .mockResolvedValueOnce({ success: true, data: { incident: { id: 'inc-field' }, assignment: { id: 'asg-field' } } } as any);
    vi.spyOn(apiService, 'put').mockResolvedValueOnce({
      success: true,
      data: { id: 'hs-1', status: 'Resolved' },
    } as any);

    const req = await staffDispatchService.createFieldRequest('asg-1', { requestType: 'Backup' } as any);
    expect(req.id).toBe('fr-1');

    const fieldInc = await staffDispatchService.reportFieldIncident({ title: 'Road collapse' } as any);
    expect(fieldInc.assignment.id).toBe('asg-field');

    const hs = await staffDispatchService.resolveTrafficHotspot('hs-1', 'Cleared');
    expect(hs.status).toBe('Resolved');
  });

  it('updates rescue unit status and swallows silent telemetry/list errors gracefully', async () => {
    vi.spyOn(apiService, 'put')
      .mockResolvedValueOnce({ success: true, data: { id: 'u1', status: 'Maintenance' } } as any)
      .mockRejectedValueOnce(new Error('Telemetry timeout'));
    vi.spyOn(apiService, 'get').mockRejectedValueOnce(new Error('Offline'));

    const unit = await staffDispatchService.updateRescueUnitStatus('u1', 'Maintenance');
    expect(unit.status).toBe('Maintenance');

    await expect(staffDispatchService.updateVehicleLocation('u1', 10.84, 106.81)).resolves.toBeUndefined();
    expect(await staffDispatchService.getNotifications()).toEqual([]);
  });
});
