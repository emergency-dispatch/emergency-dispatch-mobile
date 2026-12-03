import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { incidentService } from '@/services/incident.service';
import { apiService } from '@/api/client';

const SHTP_SQUARE_POLYGON = JSON.stringify({
  type: 'Polygon',
  coordinates: [
    [
      [106.78, 10.82],
      [106.84, 10.82],
      [106.84, 10.87],
      [106.78, 10.87],
      [106.78, 10.82],
    ],
  ],
});

const POLYGON_WITH_HOLE = JSON.stringify({
  type: 'Polygon',
  coordinates: [
    [
      [106.78, 10.82],
      [106.84, 10.82],
      [106.84, 10.87],
      [106.78, 10.87],
      [106.78, 10.82],
    ],
    [
      [106.8, 10.84],
      [106.82, 10.84],
      [106.82, 10.85],
      [106.8, 10.85],
      [106.8, 10.84],
    ],
  ],
});

const MULTIPOLYGON_GEOJSON = JSON.stringify({
  type: 'MultiPolygon',
  coordinates: [
    [
      [
        [106.78, 10.82],
        [106.8, 10.82],
        [106.8, 10.84],
        [106.78, 10.84],
        [106.78, 10.82],
      ],
    ],
    [
      [
        [106.82, 10.85],
        [106.84, 10.85],
        [106.84, 10.87],
        [106.82, 10.87],
        [106.82, 10.85],
      ],
    ],
  ],
});

let mockEpoch = new Date('2026-12-03T10:00:00Z').getTime();

describe('incidentService geofencing & cooldown', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useFakeTimers();
    // Advance clock past 60s TTL each test so service-area cache refreshes cleanly
    mockEpoch += 120_000;
    vi.setSystemTime(mockEpoch);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('allows coordinates inside GeoJSON Polygon service area', async () => {
    vi.spyOn(apiService, 'get').mockResolvedValueOnce({
      success: true,
      data: {
        enabled: true,
        name: 'SHTP',
        centerLat: 10.845,
        centerLng: 106.81,
        radiusKm: 4.5,
        boundaryGeoJson: SHTP_SQUARE_POLYGON,
        rejectOutside: true,
      },
    } as any);

    const res = await incidentService.checkOutsideServiceArea(10.845, 106.81);
    expect(res.isOutside).toBe(false);
    expect(res.distanceOutsideKm).toBe(0);
  });

  it('rejects coordinates outside GeoJSON Polygon with distanceOutsideKm > 0 (TC_SVA_001 reject mode)', async () => {
    vi.spyOn(apiService, 'get').mockResolvedValueOnce({
      success: true,
      data: {
        enabled: true,
        name: 'SHTP',
        centerLat: 10.845,
        centerLng: 106.81,
        radiusKm: 4.5,
        boundaryGeoJson: SHTP_SQUARE_POLYGON,
        rejectOutside: true,
      },
    } as any);

    // District 1 coordinate from TC_SVA_001
    const res = await incidentService.checkOutsideServiceArea(10.7769, 106.7009);
    expect(res.isOutside).toBe(true);
    expect(res.distanceOutsideKm).toBeGreaterThan(5);
    expect(res.area?.name).toBe('SHTP');
  });

  it('treats point inside an exclusion hole of a GeoJSON Polygon as outside', async () => {
    vi.spyOn(apiService, 'get').mockResolvedValueOnce({
      success: true,
      data: {
        enabled: true,
        name: 'SHTP Hole Test',
        centerLat: 10.845,
        centerLng: 106.81,
        radiusKm: 5,
        boundaryGeoJson: POLYGON_WITH_HOLE,
        rejectOutside: true,
      },
    } as any);

    const res = await incidentService.checkOutsideServiceArea(10.845, 106.81);
    expect(res.isOutside).toBe(true);
  });

  it('supports GeoJSON MultiPolygon geometry across disjoint zones', async () => {
    vi.spyOn(apiService, 'get').mockResolvedValueOnce({
      success: true,
      data: {
        enabled: true,
        name: 'Multi Zone',
        centerLat: 10.84,
        centerLng: 106.81,
        radiusKm: 5,
        boundaryGeoJson: MULTIPOLYGON_GEOJSON,
        rejectOutside: true,
      },
    } as any);

    const insideSecond = await incidentService.checkOutsideServiceArea(10.86, 106.83);
    expect(insideSecond.isOutside).toBe(false);

    const inGap = await incidentService.checkOutsideServiceArea(10.845, 106.81);
    expect(inGap.isOutside).toBe(true);
  });

  it('allows SOS in flag mode when rejectOutside is false (TC_SVA_001 step 4)', async () => {
    vi.spyOn(apiService, 'get').mockResolvedValueOnce({
      success: true,
      data: {
        enabled: true,
        name: 'SHTP',
        centerLat: 10.845,
        centerLng: 106.81,
        radiusKm: 4.5,
        boundaryGeoJson: SHTP_SQUARE_POLYGON,
        rejectOutside: false,
      },
    } as any);

    const res = await incidentService.checkOutsideServiceArea(10.7769, 106.7009);
    expect(res.isOutside).toBe(false);
  });

  it('falls back to Haversine radius check when boundaryGeoJson is absent or malformed', async () => {
    vi.spyOn(apiService, 'get').mockResolvedValueOnce({
      success: true,
      data: {
        enabled: true,
        name: 'Radius Only',
        centerLat: 10.8441,
        centerLng: 106.8089,
        radiusKm: 2,
        boundaryGeoJson: '{invalid-json',
        rejectOutside: true,
      },
    } as any);

    const inside = await incidentService.checkOutsideServiceArea(10.845, 106.81);
    expect(inside.isOutside).toBe(false);

    const outside = await incidentService.checkOutsideServiceArea(10.7769, 106.7009);
    expect(outside.isOutside).toBe(true);
    expect(outside.distanceOutsideKm).toBeGreaterThan(8);
  });

  it('returns not-outside when service area enforcement is disabled', async () => {
    vi.spyOn(apiService, 'get').mockResolvedValueOnce({
      success: true,
      data: {
        enabled: false,
        name: 'SHTP',
        centerLat: 10.8441,
        centerLng: 106.8089,
        radiusKm: 4.5,
        rejectOutside: true,
      },
    } as any);

    const res = await incidentService.checkOutsideServiceArea(21.0285, 105.8542);
    expect(res.isOutside).toBe(false);
    expect(res.area?.enabled).toBe(false);
  });

  it('caches service area for 60s and clamps report cooldown minutes to [0, 60]', async () => {
    const getSpy = vi.spyOn(apiService, 'get')
      .mockResolvedValueOnce({
        success: true,
        data: { enabled: false, name: 'SHTP', centerLat: 10.84, centerLng: 106.8, radiusKm: 4 },
      } as any)
      .mockResolvedValueOnce({
        success: true,
        data: { reportCooldownMinutes: 120 },
      } as any)
      .mockResolvedValueOnce({
        success: true,
        data: { reportCooldownMinutes: -5 },
      } as any);

    await incidentService.getServiceArea();
    await incidentService.getServiceArea();
    expect(getSpy).toHaveBeenCalledTimes(1);

    const maxMs = await incidentService.getReportCooldownMs(true);
    expect(maxMs).toBe(60 * 60_000);
    expect(incidentService.getCachedReportCooldownMs()).toBe(60 * 60_000);

    const minMs = await incidentService.getReportCooldownMs(true);
    expect(minMs).toBe(0);
  });
});
