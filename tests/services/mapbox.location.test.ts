import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as Location from 'expo-location';
import { mapboxService, isValidVietnamRoute, isRawCoordinateAddress } from '@/services/mapbox.service';
import { locationService, isCoordinatesInVietnam, DEFAULT_VN_LOCATION } from '@/services/location.service';
import { useLocationStore } from '@/store/useLocationStore';
import i18n from '@/i18n';

describe('mapboxService & locationService', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await i18n.changeLanguage('vi');
    (mapboxService as any).mapboxGeocodeDisabled = false;
  });

  it('reverseGeocode returns Mapbox address when primary API succeeds', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ features: [{ place_name: 'Khu CNC, TP. Thủ Đức, TP.HCM' }] }),
    } as any);

    const addr = await mapboxService.reverseGeocode(10.8441, 106.8089);
    expect(addr).toBe('Khu CNC, TP. Thủ Đức, TP.HCM');
  });

  it('reverseGeocode falls back across Native OS, OSM Nominatim, Photon and then GPS coordinates', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({ ok: false, status: 500 } as any)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          display_name: 'FPT University, D1, Long Thanh My, Thu Duc, Ho Chi Minh, Vietnam',
        }),
      } as any);

    const osmAddr = await mapboxService.reverseGeocode(10.8415, 106.8098);
    expect(osmAddr).toBe('FPT University, D1, Long Thanh My, Thu Duc');

    // Photon fallback when Mapbox & OSM fail
    vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('Mapbox down'))
      .mockRejectedValueOnce(new Error('OSM rate limited'))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          features: [
            { properties: { name: 'FPT Software', street: 'Đường D1', district: 'Long Thạnh Mỹ', city: 'TP. Thủ Đức' } },
          ],
        }),
      } as any);
    const photonAddr = await mapboxService.reverseGeocode(10.8477, 106.8026);
    expect(photonAddr).toBe('FPT Software, Đường D1, Long Thạnh Mỹ, TP. Thủ Đức');

    // All 4 geocoders fail -> raw GPS coordinates
    vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('Mapbox down'))
      .mockRejectedValueOnce(new Error('OSM down'))
      .mockRejectedValueOnce(new Error('Photon down'));

    await i18n.changeLanguage('en');
    const fallback = await mapboxService.reverseGeocode(10.8415, 106.8098);
    expect(fallback).toBe('GPS Coordinates (10.84150, 106.80980)');

    expect(isRawCoordinateAddress('Tọa độ GPS (10.84776, 106.80266)')).toBe(true);
    expect(isRawCoordinateAddress('10.84776, 106.80266')).toBe(true);
    expect(isRawCoordinateAddress('Đang xác định địa chỉ...')).toBe(true);
    expect(isRawCoordinateAddress('Đường D1, Khu Công nghệ cao, TP. Thủ Đức')).toBe(false);
  });

  it('searchLocation returns empty for blank query and sorts Mapbox hits by proximity', async () => {
    expect(await mapboxService.searchLocation('   ')).toEqual([]);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        features: [
          {
            properties: { feature_type: 'poi', name: 'Far Spot', full_address: 'District 1' },
            geometry: { coordinates: [106.7, 10.77] },
          },
          {
            properties: { feature_type: 'poi', name: 'Near Spot', full_address: 'SHTP' },
            geometry: { coordinates: [106.809, 10.844] },
          },
        ],
      }),
    } as any);

    const hits = await mapboxService.searchLocation('Hospital test unique 1');
    expect(hits).toHaveLength(2);
    expect(hits[0].name).toContain('Near Spot');
  });

  it('getRouteWithDetails falls back to OSRM and then straight-line Haversine approximation', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('Mapbox timeout'))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          routes: [
            {
              distance: 3250,
              duration: 360,
              geometry: { coordinates: [[106.8, 10.84], [106.82, 10.85]] },
            },
          ],
        }),
      } as any);

    const osrmRoute = await mapboxService.getRouteWithDetails(
      { latitude: 10.8401, longitude: 106.8001 },
      { latitude: 10.8501, longitude: 106.8201 },
    );
    expect(osrmRoute.distanceKm).toBe(3.3);
    expect(osrmRoute.durationMinutes).toBe(6);
    expect(osrmRoute.isApproximate).toBeUndefined();

    vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('Mapbox err'))
      .mockRejectedValueOnce(new Error('OSRM err'));

    const approx = await mapboxService.getRouteWithDetails(
      { latitude: 10.8002, longitude: 106.7002 },
      { latitude: 10.8502, longitude: 106.8002 },
    );
    expect(approx.isApproximate).toBe(true);
    expect(approx.points).toHaveLength(2);
    expect(approx.distanceKm).toBeGreaterThan(10);
  });

  it('builds valid Mapbox static map URL and validates Vietnam route boundaries', () => {
    const url = mapboxService.getStaticMapUrl({ latitude: 10.84, longitude: 106.81, zoom: 16 });
    expect(url).toContain('pin-s+dc2626(106.81,10.84)');
    expect(url).toContain('106.81,10.84,16,0/600x400@2x');

    expect(
      isValidVietnamRoute([
        { latitude: 10.84, longitude: 106.81 },
        { latitude: 21.02, longitude: 105.85 },
      ]),
    ).toBe(true);
    expect(isValidVietnamRoute([])).toBe(false);
    expect(isValidVietnamRoute([{ latitude: 37.42, longitude: -122.08 }])).toBe(false);
  });

  it('isCoordinatesInVietnam checks bounding box and rejects null/emulator US coords', () => {
    expect(isCoordinatesInVietnam(10.8441, 106.8089)).toBe(true);
    expect(isCoordinatesInVietnam(8.0, 102.0)).toBe(true);
    expect(isCoordinatesInVietnam(24.5, 111.0)).toBe(true);
    expect(isCoordinatesInVietnam(37.42, -122.08)).toBe(false);
    expect(isCoordinatesInVietnam(undefined, 106.8)).toBe(false);
  });

  it('locationService falls back to DEFAULT_VN_LOCATION on denied permission or Mountain View GPS', async () => {
    vi.mocked(Location.getForegroundPermissionsAsync).mockResolvedValueOnce({ status: 'denied' } as any);
    vi.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValueOnce({ status: 'denied' } as any);

    const deniedLoc = await locationService.getCurrentLocation();
    expect(deniedLoc).toEqual(DEFAULT_VN_LOCATION);

    vi.mocked(Location.getForegroundPermissionsAsync).mockResolvedValueOnce({ status: 'granted' } as any);
    vi.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce(null);
    vi.mocked(Location.getCurrentPositionAsync).mockResolvedValueOnce({
      coords: { latitude: 37.422, longitude: -122.084, accuracy: 10 },
    } as any);
    vi.spyOn(mapboxService, 'reverseGeocode').mockResolvedValueOnce('FPT Station SHTP');

    const guardedLoc = await locationService.getCurrentLocation();
    expect(guardedLoc.latitude).toBe(DEFAULT_VN_LOCATION.latitude);
    expect(guardedLoc.longitude).toBe(DEFAULT_VN_LOCATION.longitude);
    expect(guardedLoc.address).toBe('FPT Station SHTP');
  });

  it('locationService uses fresh lastKnown immediately via onCoords without overwriting manual pin', async () => {
    vi.mocked(Location.getForegroundPermissionsAsync).mockResolvedValueOnce({ status: 'granted' } as any);
    vi.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce({
      timestamp: Date.now() - 5000,
      coords: { latitude: 10.8442, longitude: 106.8091, accuracy: 20 },
    } as any);
    const getCurrentSpy = vi.mocked(Location.getCurrentPositionAsync);
    getCurrentSpy.mockClear();

    let resolveGeocode!: (addr: string) => void;
    vi.spyOn(mapboxService, 'reverseGeocode').mockReturnValueOnce(
      new Promise<string>((r) => {
        resolveGeocode = r;
      })
    );

    const seenCoords: Array<{ latitude: number; longitude: number }> = [];
    const pendingLoc = locationService.getCurrentLocation({
      onCoords: (c) => seenCoords.push({ latitude: c.latitude, longitude: c.longitude }),
    });

    // Wait a tick for lastKnown + onCoords before geocode resolves
    await new Promise((r) => setTimeout(r, 10));
    expect(getCurrentSpy).not.toHaveBeenCalled();
    expect(seenCoords).toEqual([{ latitude: 10.8442, longitude: 106.8091 }]);

    resolveGeocode('Đường D1, SHTP');
    const finalLoc = await pendingLoc;
    expect(finalLoc.address).toBe('Đường D1, SHTP');

    // Manual pin mid-flight must not be overwritten when refreshLocation resolves
    useLocationStore.setState({ isCustomLocation: false, hasLoadedInitialLocation: false, isFetchingLocation: false });
    vi.spyOn(locationService, 'getCurrentLocation').mockImplementationOnce(async () => {
      useLocationStore.getState().setLocation(10.85, 106.82, 'Pinned Spot', true);
      return { latitude: 10.84, longitude: 106.81, address: 'Old GPS' };
    });
    const res = await useLocationStore.getState().refreshLocation(true);
    expect(res.address).toBe('Pinned Spot');
    expect(useLocationStore.getState().coords).toEqual({ latitude: 10.85, longitude: 106.82 });
  });

  it('locationService forceFresh + skipAddress fetches fresh GPS without calling reverseGeocode (Staff telemetry)', async () => {
    vi.mocked(Location.getForegroundPermissionsAsync).mockResolvedValueOnce({ status: 'granted' } as any);
    vi.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce({
      timestamp: Date.now() - 2000,
      coords: { latitude: 10.8442, longitude: 106.8091, accuracy: 15 },
    } as any);
    vi.mocked(Location.getCurrentPositionAsync).mockResolvedValueOnce({
      coords: { latitude: 10.8460, longitude: 106.8110, accuracy: 8 },
    } as any);
    const reverseSpy = vi.spyOn(mapboxService, 'reverseGeocode');

    const telemetryLoc = await locationService.getCurrentLocation({ forceFresh: true, skipAddress: true });
    expect(telemetryLoc.latitude).toBe(10.8460);
    expect(telemetryLoc.longitude).toBe(106.8110);
    expect(telemetryLoc.address).toBe('');
    expect(reverseSpy).not.toHaveBeenCalled();
  });

  it('reverseGeocode falls back to native OS Location.reverseGeocodeAsync when Mapbox and Nominatim fail', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({ ok: false, status: 403 } as any)
      .mockResolvedValueOnce({ ok: false, status: 429 } as any);
    vi.mocked(Location.reverseGeocodeAsync).mockResolvedValueOnce([
      {
        streetNumber: 'E2a-7',
        street: 'Đường D1',
        district: 'Long Thạnh Mỹ',
        subregion: 'TP. Thủ Đức',
        city: 'TP. Hồ Chí Minh',
      } as any,
    ]);

    const addr = await mapboxService.reverseGeocode(10.8419, 106.8099);
    expect(addr).toBe('E2a-7 Đường D1, Long Thạnh Mỹ, TP. Thủ Đức, TP. Hồ Chí Minh');
  });
});
