import { describe, it, expect, vi, beforeEach } from 'vitest';
import { incidentService } from '@/services/incident.service';
import { apiService } from '@/api/client';
import i18n from '@/i18n';

describe('incidentService (SOS, reports, unlink, supplements & tracking)', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await i18n.changeLanguage('vi');
  });

  it('creates an SOS incident with reportedEventType, photo mediaUrls and audioAttachments', async () => {
    const created = { id: 'inc-1', code: 'INC-2026-001', status: 'Pending' };
    const postSpy = vi.spyOn(apiService, 'post').mockResolvedValueOnce({ success: true, data: created } as any);

    const payload = {
      title: 'Báo động SOS Khẩn cấp',
      description: 'Cháy nhà xưởng khu B',
      latitude: 10.8441,
      longitude: 106.8089,
      locationAddress: 'Khu CNC, TP. Thủ Đức',
      mediaUrls: ['https://res.cloudinary.com/demo/image/upload/scene.jpg'],
      audioAttachments: [{ uploadToken: 'aud-tok-1' }],
      reportedEventType: 'FireExplosion' as const,
    };

    const res = await incidentService.createIncident(payload);
    expect(res).toEqual(created);
    expect(postSpy).toHaveBeenCalledWith(
      '/incidents',
      expect.objectContaining({
        ...payload,
        idempotencyKey: expect.stringMatching(/^mob_/),
      }),
    );
  });

  it('throws server error when createIncident returns unsuccessful response', async () => {
    vi.spyOn(apiService, 'post').mockResolvedValueOnce({
      success: false,
      message: 'Ngoài vùng phục vụ',
    } as any);

    await expect(
      incidentService.createIncident({
        title: 'SOS',
        description: 'Test',
        latitude: 10.77,
        longitude: 106.7,
        locationAddress: 'Q1',
      }),
    ).rejects.toThrow('Ngoài vùng phục vụ');
  });

  it('fetches paginated citizen my-reports list and throws on unsuccessful response', async () => {
    vi.spyOn(apiService, 'get').mockResolvedValueOnce({
      success: true,
      data: {
        items: [{ id: 'inc-2', code: 'INC-002', linkedToIncidentId: 'inc-1', linkedToIncidentCode: 'INC-001' }],
        totalCount: 1,
        pageIndex: 1,
        pageSize: 20,
      },
    } as any);

    const page = await incidentService.getMyReports({ pageSize: 20 });
    expect(page.items).toHaveLength(1);
    expect(page.items[0].linkedToIncidentCode).toBe('INC-001');

    vi.spyOn(apiService, 'get').mockResolvedValueOnce({ success: false } as any);
    await expect(incidentService.getMyReports({ pageIndex: 2, pageSize: 10 })).rejects.toThrow(
      'Không thể lấy lịch sử báo cáo.',
    );
  });

  it('cancels an incident with default reason when omitted and passes guestCancellationToken', async () => {
    const putSpy = vi.spyOn(apiService, 'put').mockResolvedValueOnce({
      success: true,
      data: { id: 'inc-3', status: 'Cancelled' },
    } as any);

    const res = await incidentService.cancelIncident('inc-3', undefined, 'guest-tok-9');
    expect(res.status).toBe('Cancelled');
    expect(putSpy).toHaveBeenCalledWith('/incidents/inc-3/cancel', {
      reason: 'Người dân bấm nhầm nút SOS',
      guestCancellationToken: 'guest-tok-9',
    });
  });

  it('unlinks a duplicate-merged incident via PUT /api/incidents/{id}/unlink', async () => {
    const putSpy = vi.spyOn(apiService, 'put').mockResolvedValueOnce({
      success: true,
      data: { id: 'inc-dup', status: 'Pending', linkedToIncidentId: null },
    } as any);

    const res = await incidentService.unlinkIncident('inc-dup', 'Different accident', 'gtok');
    expect(res.linkedToIncidentId).toBeNull();
    expect(putSpy).toHaveBeenCalledWith('/incidents/inc-dup/unlink', {
      reason: 'Different accident',
      guestCancellationToken: 'gtok',
    });
  });

  it('adds citizen supplement with note, mediaUrls and audioAttachments', async () => {
    const postSpy = vi.spyOn(apiService, 'post').mockResolvedValueOnce({
      success: true,
      data: { id: 'sup-1', note: 'Có 2 nạn nhân', createdAt: '2026-12-03T10:00:00Z' },
    } as any);

    const sup = await incidentService.addSupplement('inc-1', {
      note: 'Có 2 nạn nhân',
      mediaUrls: ['https://res.cloudinary.com/demo/image/upload/p2.jpg'],
      audioAttachments: [{ uploadToken: 'aud-2' }],
    });

    expect(sup.id).toBe('sup-1');
    expect(postSpy).toHaveBeenCalledWith('/incidents/inc-1/supplements', {
      note: 'Có 2 nạn nhân',
      mediaUrls: ['https://res.cloudinary.com/demo/image/upload/p2.jpg'],
      audioAttachments: [{ uploadToken: 'aud-2' }],
    });
  });

  it('retrieves signed audio playback URL and throws when URL missing', async () => {
    vi.spyOn(apiService, 'get').mockResolvedValueOnce({
      success: true,
      data: { url: 'https://cdn.example/audio.m4a?sig=1', expiresAt: '2026-12-03T10:05:00Z' },
    } as any);

    const playback = await incidentService.getAudioPlaybackUrl('inc-1', 'med-1');
    expect(playback.url).toContain('audio.m4a');

    vi.spyOn(apiService, 'get').mockResolvedValueOnce({ success: false } as any);
    await expect(incidentService.getAudioPlaybackUrl('inc-1', 'med-1')).rejects.toThrow();
  });

  it('fetches live dispatch tracking for an incident and rejects when unavailable', async () => {
    vi.spyOn(apiService, 'get').mockResolvedValueOnce({
      success: true,
      data: { incidentId: 'inc-1', plateNumber: '51A-114.01', estimatedArrivalMinutes: 4 },
    } as any);

    const tracking = await incidentService.getTracking('inc-1');
    expect(tracking.plateNumber).toBe('51A-114.01');

    vi.spyOn(apiService, 'get').mockResolvedValueOnce({ success: false } as any);
    await expect(incidentService.getTracking('inc-none')).rejects.toThrow();
  });

  it('returns citizen map active incidents and public alerts with safe empty fallback on error', async () => {
    vi.spyOn(apiService, 'get')
      .mockResolvedValueOnce({ success: true, data: { items: [{ id: 'm1' }] } } as any)
      .mockRejectedValueOnce(new Error('Network down'));

    expect(await incidentService.getCitizenMapIncidents()).toEqual([{ id: 'm1' }]);
    expect(await incidentService.getCitizenIncidentAlerts()).toEqual([]);
  });
});
