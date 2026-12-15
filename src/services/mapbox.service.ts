import * as Location from 'expo-location';
import { apiService } from '../api/client';
import { Endpoints } from '../api/endpoints';
import { getCurrentLanguage } from '../i18n';
import type { BackendApiResponse } from '../types/auth';
import type { AssignmentRouteDto, TrafficAvoidPointDto } from '../types/dispatch';

export const MAPBOX_ACCESS_TOKEN =
  process.env.EXPO_PUBLIC_MAPBOX_TOKEN ||
  process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN ||
  process.env.VITE_MAPBOX_TOKEN ||
  'pk.eyJ1IjoiaG9taW5obmdoaWEiLCJhIjoiY210d2ZicjlvMDlhdDJ4cXk0Nmt4aGRqaiJ9.fNSi9B1nMWHMmIL7fsjypA';

export const MAPBOX_STYLE = 'mapbox://styles/mapbox/streets-v12';

export interface GeoLocation {
  latitude: number;
  longitude: number;
  address?: string;
}

export interface MapMarkerItem {
  id: string;
  title: string;
  description: string;
  latitude: number;
  longitude: number;
  type: 'hospital' | 'incident' | 'public_incident' | 'shelter' | 'fire_station' | 'ambulance' | 'rescue_unit' | 'station';
  severity?: 'Low' | 'Medium' | 'High' | 'Critical' | 0 | 1 | 2 | 3 | 'Unclassified' | 'Level1' | 'Level2' | 'Level3' | string;
  category?: 'fire' | 'accident' | 'medical' | 'hazard' | string;
  unitType?: string;
  status?: string;
  code?: string;
  imageUrl?: string;
  statusLabel?: string;
  plateNumber?: string;
  phoneNumber?: string;
  etaMinutes?: number;
  distanceKm?: number;
  heading?: number;
  isMine?: boolean;
  hasTrafficJam?: boolean;
  trafficWarning?: string;
}

export interface RoutePoint {
  latitude: number;
  longitude: number;
}

const routeCache = new Map<string, { result: RouteDetailResult; timestamp: number }>();
const ROUTE_CACHE_TTL_MS = 60000; // 60s in-memory route cache
const AVOID_POINTS_CACHE_TTL_MS = 15000;
const AVOID_MIN_ENDPOINT_METERS = 300;
const MAPBOX_MAX_EXCLUDE_POINTS = 50;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let avoidPointsCache: { points: TrafficAvoidPointDto[]; ts: number } | null = null;

const approxMetersBetween = (lat1: number, lng1: number, lat2: number, lng2: number): number => {
  const mPerDegLat = 111_320;
  const mPerDegLng = 111_320 * Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  return Math.hypot((lat2 - lat1) * mPerDegLat, (lng2 - lng1) * mPerDegLng);
};

const getTrafficAvoidPoints = async (): Promise<TrafficAvoidPointDto[]> => {
  if (avoidPointsCache && Date.now() - avoidPointsCache.ts < AVOID_POINTS_CACHE_TTL_MS) {
    return avoidPointsCache.points;
  }
  try {
    const res = await apiService.get<BackendApiResponse<TrafficAvoidPointDto[]>>(
      Endpoints.TRAFFIC.AVOID_POINTS
    );
    const points = res?.success && Array.isArray(res.data) ? res.data : [];
    avoidPointsCache = { points, ts: Date.now() };
    return points;
  } catch {
    return [];
  }
};

// Mặc định ưu tiên Khu Công nghệ cao (SHTP) & TP.HCM khi tìm địa chỉ
const SHTP_ANCHOR = { latitude: 10.8441, longitude: 106.8089 };
// Khung TP.HCM + TP. Thủ Đức + Khu CNC + vùng giáp ranh: minLng, minLat, maxLng, maxLat
const HCM_BBOX = '106.35,10.35,107.03,11.16';
// Nominatim viewbox theo chuẩn minLng,maxLat,maxLng,minLat
const HCM_NOMINATIM_VIEWBOX = '106.35,11.16,107.03,10.35';
const SEARCH_CACHE_TTL_MS = 120000;
const REVERSE_GEOCODE_CACHE_TTL_MS = 600_000; // 10m — street name at ~11m grid doesn't change
const searchCache = new Map<string, { items: Array<{ name: string; latitude: number; longitude: number }>; ts: number }>();
const reverseGeocodeCache = new Map<string, { address: string; ts: number }>();
const inFlightReverseGeocode = new Map<string, Promise<string>>();

/** Nhận diện địa chỉ chưa phân giải được (rỗng, đang tải, "Tọa độ GPS (...)", hoặc chuỗi "lat, lng" thô). */
export const isRawCoordinateAddress = (address?: string | null): boolean => {
  const s = String(address || '').trim();
  if (!s) return true;
  if (/^(tọa độ gps|gps coordinates|đang xác định|resolving address)/i.test(s)) return true;
  if (/^[+-]?\d+(?:\.\d+)?\s*,\s*[+-]?\d+(?:\.\d+)?$/.test(s)) return true;
  return false;
};

const sqDistToAnchor = (lat: number, lng: number, anchor: { latitude: number; longitude: number }) =>
  (lat - anchor.latitude) ** 2 + (lng - anchor.longitude) ** 2;

class MapboxService {
  private mapboxGeocodeDisabled = false;

  /**
   * Reverse geocode coordinates to human-readable Vietnamese address.
   * Deduplicated in-flight; fallback order: Mapbox → Native OS Geocoder → OSM Nominatim / Photon → raw GPS.
   */
  async reverseGeocode(latitude: number, longitude: number): Promise<string> {
    const lang = getCurrentLanguage() === 'en' ? 'en' : 'vi';
    const cacheKey = `${lang}|${latitude.toFixed(4)},${longitude.toFixed(4)}`;
    const cached = reverseGeocodeCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < REVERSE_GEOCODE_CACHE_TTL_MS) {
      return cached.address;
    }

    const existing = inFlightReverseGeocode.get(cacheKey);
    if (existing) return existing;

    const job = (async () => {
      const saveAndReturn = (addr: string) => {
        reverseGeocodeCache.set(cacheKey, { address: addr, ts: Date.now() });
        return addr;
      };

      // 1. Try Mapbox Geocoding API (3s timeout so slow networks never hang location refresh)
      if (MAPBOX_ACCESS_TOKEN && !MAPBOX_ACCESS_TOKEN.includes('dummy') && !this.mapboxGeocodeDisabled) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 3000);
        try {
          const mapboxUrl = `https://api.mapbox.com/geocoding/v5/mapbox.places/${longitude},${latitude}.json?access_token=${MAPBOX_ACCESS_TOKEN}&country=VN&language=vi`;
          const res = await fetch(mapboxUrl, { signal: controller.signal });
          if (res.status === 401 || res.status === 403) {
            this.mapboxGeocodeDisabled = true;
          } else if (res.ok) {
            const data = await res.json();
            if (data.features && data.features.length > 0 && data.features[0]?.place_name) {
              return saveAndReturn(data.features[0].place_name);
            }
          }
        } catch (err) {
          console.warn('Mapbox reverseGeocode failed, switching to fallback geocoders:', err);
        } finally {
          clearTimeout(timeoutId);
        }
      }

      // 2. Native OS Geocoder (Google Play Services / CoreLocation — nhanh, không bị OSM rate-limit)
      try {
        let nativeTimer: ReturnType<typeof setTimeout> | undefined;
        const nativeHits = await Promise.race([
          Location.reverseGeocodeAsync({ latitude, longitude }).catch(() => []),
          new Promise<Location.LocationGeocodedAddress[]>((resolve) => {
            nativeTimer = setTimeout(() => resolve([]), 2500);
          }),
        ]).finally(() => {
          if (nativeTimer) clearTimeout(nativeTimer);
        });
        const hit = nativeHits?.[0];
        if (hit) {
          const streetLine = [hit.streetNumber, hit.street].filter(Boolean).join(' ').trim();
          const parts = Array.from(
            new Set(
              [streetLine || hit.name, hit.district, hit.subregion, hit.city || hit.region]
                .map((p) => (p || '').trim())
                .filter((p) => Boolean(p) && !/^[0-9A-Z]{4}\+[0-9A-Z]{2,}/.test(p))
            )
          );
          if (parts.length > 0) {
            return saveAndReturn(parts.slice(0, 4).join(', '));
          }
          const formatted = String((hit as any).formattedAddress || '')
            .replace(/^[0-9A-Z]{4}\+[0-9A-Z]{2,},?\s*/i, '')
            .trim();
          if (formatted) {
            return saveAndReturn(formatted);
          }
        }
      } catch {
        // Fallback to OSM / Photon below
      }

      // 3. OpenStreetMap Nominatim (3.5s timeout)
      {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 3500);
        try {
          const osmUrl = `https://nominatim.openstreetmap.org/reverse?lat=${latitude}&lon=${longitude}&format=json&accept-language=${lang}`;
          const res = await fetch(osmUrl, {
            headers: { 'User-Agent': 'ResQ-EmergencyDispatch-Mobile/1.1.2' },
            signal: controller.signal,
          });
          if (res?.ok) {
            const data = await res.json();
            if (data?.display_name) {
              const parts = data.display_name.split(', ');
              const addr = parts.length > 4 ? parts.slice(0, 4).join(', ') : data.display_name;
              return saveAndReturn(addr);
            }
          }
        } catch {
          // Fallback to Photon below
        } finally {
          clearTimeout(timeoutId);
        }
      }

      // 4. Photon OSM reverse geocoder (miễn phí, không giới hạn gắt 1 req/s như Nominatim)
      {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 3000);
        try {
          const photonUrl = `https://photon.komoot.io/reverse?lat=${latitude}&lon=${longitude}&lang=default`;
          const res = await fetch(photonUrl, { signal: controller.signal });
          if (res?.ok) {
            const data = await res.json();
            const p = data?.features?.[0]?.properties;
            if (p) {
              const street = [p.housenumber, p.street].filter(Boolean).join(' ').trim();
              const parts = Array.from(
                new Set(
                  [p.name && p.name !== street ? p.name : null, street, p.district || p.suburb || p.locality, p.city || p.county || p.state]
                    .map((x) => (x || '').trim())
                    .filter(Boolean)
                )
              );
              if (parts.length > 0) {
                return saveAndReturn(parts.slice(0, 4).join(', '));
              }
            }
          }
        } catch {
          // Fallback to raw coordinates
        } finally {
          clearTimeout(timeoutId);
        }
      }

      const isEn = lang === 'en';
      return isEn
        ? `GPS Coordinates (${latitude.toFixed(5)}, ${longitude.toFixed(5)})`
        : `Tọa độ GPS (${latitude.toFixed(5)}, ${longitude.toFixed(5)})`;
    })().finally(() => {
      inFlightReverseGeocode.delete(cacheKey);
    });

    inFlightReverseGeocode.set(cacheKey, job);
    return job;
  }

  /**
   * Đảm bảo địa chỉ gửi lên SOS là tên đường/khu vực đọc được nếu có thể (giới hạn 2.5s để không làm chậm gửi SOS).
   */
  async resolveReadableAddress(latitude: number, longitude: number, currentAddress?: string | null): Promise<string> {
    if (!isRawCoordinateAddress(currentAddress)) {
      return String(currentAddress).trim();
    }
    const fallback =
      currentAddress && !/^(đang xác định|resolving address)/i.test(currentAddress.trim())
        ? currentAddress.trim()
        : (getCurrentLanguage() === 'en'
            ? `GPS Coordinates (${latitude.toFixed(5)}, ${longitude.toFixed(5)})`
            : `Tọa độ GPS (${latitude.toFixed(5)}, ${longitude.toFixed(5)})`);
    let timerId: ReturnType<typeof setTimeout> | undefined;
    try {
      const resolved = await Promise.race([
        this.reverseGeocode(latitude, longitude).catch(() => fallback),
        new Promise<string>((resolve) => {
          timerId = setTimeout(() => resolve(fallback), 2500);
        }),
      ]);
      return resolved || fallback;
    } finally {
      if (timerId) clearTimeout(timerId);
    }
  }

  /**
   * Tìm kiếm địa điểm ưu tiên TP.HCM & Khu Công nghệ cao (SHTP) để kết quả nhanh và không nhảy sang tỉnh khác.
   */
  async searchLocation(
    query: string,
    options?: {
      allowNominatim?: boolean;
      proximity?: { latitude: number; longitude: number };
      boundedToHcm?: boolean;
    }
  ): Promise<Array<{ name: string; latitude: number; longitude: number }>> {
    const trimmed = query.trim();
    if (!trimmed) return [];

    const allowNominatim = options?.allowNominatim ?? true;
    const boundedToHcm = options?.boundedToHcm ?? true;
    const anchor =
      options?.proximity && !isNaN(options.proximity.latitude) && !isNaN(options.proximity.longitude) && options.proximity.latitude !== 0
        ? options.proximity
        : SHTP_ANCHOR;

    const cacheKey = `${trimmed.toLowerCase()}|${boundedToHcm ? 1 : 0}|${anchor.latitude.toFixed(2)},${anchor.longitude.toFixed(2)}`;
    const cached = searchCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < SEARCH_CACHE_TTL_MS) {
      return cached.items;
    }

    const firstPart = trimmed.split(',')[0].trim().toLowerCase();
    const isFullCopiedAddress = trimmed.includes(',') && firstPart.length >= 3;
    const hasRelevantHit = (items: Array<{ name: string }>) =>
      firstPart.length >= 3 && items.some((m) => m.name.toLowerCase().includes(firstPart));

    const sortByAnchor = (items: Array<{ name: string; latitude: number; longitude: number }>) =>
      [...items].sort((a, b) => sqDistToAnchor(a.latitude, a.longitude, anchor) - sqDistToAnchor(b.latitude, b.longitude, anchor));

    // 1. Try Mapbox Search Box API (có cả địa điểm POI lẫn tên đường/số nhà; bỏ qua ngay nếu token 401/403)
    let mapboxItems: Array<{ name: string; latitude: number; longitude: number }> = [];
    if (MAPBOX_ACCESS_TOKEN && !MAPBOX_ACCESS_TOKEN.includes('dummy') && !this.mapboxGeocodeDisabled) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3500);
      try {
        let mapboxUrl =
          `https://api.mapbox.com/search/searchbox/v1/forward?q=${encodeURIComponent(trimmed)}` +
          `&access_token=${MAPBOX_ACCESS_TOKEN}&country=vn&language=vi&limit=5&proximity=${anchor.longitude},${anchor.latitude}`;
        if (boundedToHcm) mapboxUrl += `&bbox=${HCM_BBOX}`;
        const res = await fetch(mapboxUrl, { signal: controller.signal });
        if (res.status === 401 || res.status === 403) {
          this.mapboxGeocodeDisabled = true;
        } else if (res.ok) {
          const data = await res.json();
          if (data.features && data.features.length > 0) {
            mapboxItems = sortByAnchor(
              data.features
                .map((feat: any) => {
                  const p = feat?.properties || {};
                  const coords = feat?.geometry?.coordinates;
                  if (!Array.isArray(coords) || coords.length < 2) return null;
                  const addr = p.full_address || p.place_formatted || '';
                  const label = p.feature_type === 'poi' && p.name ? [p.name, addr].filter(Boolean).join(', ') : addr || p.name || '';
                  return label ? { name: label, latitude: coords[1], longitude: coords[0] } : null;
                })
                .filter(Boolean) as Array<{ name: string; latitude: number; longitude: number }>
            );
            if (mapboxItems.length > 0 && (!isFullCopiedAddress || hasRelevantHit(mapboxItems))) {
              searchCache.set(cacheKey, { items: mapboxItems, ts: Date.now() });
              return mapboxItems;
            }
          }
        }
      } catch {
        // Fallback below
      } finally {
        clearTimeout(timeoutId);
      }
    }

    // 2. Photon OSM (nhạy với cả tên đường, tòa nhà, trường học, bệnh viện tại Việt Nam)
    let photonItems: Array<{ name: string; latitude: number; longitude: number }> = [];
    {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3500);
      try {
        const photonUrl =
          `https://photon.komoot.io/api/?q=${encodeURIComponent(trimmed)}` +
          `&lat=${anchor.latitude}&lon=${anchor.longitude}&limit=6`;
        const res = await fetch(photonUrl, { signal: controller.signal });
        if (res.ok) {
          const data = await res.json();
          photonItems = sortByAnchor(
            (data?.features || [])
              .filter((f: any) => !f?.properties?.countrycode || String(f.properties.countrycode).toUpperCase() === 'VN')
              .map((f: any) => {
                const p = f?.properties || {};
                const coords = f?.geometry?.coordinates;
                if (!Array.isArray(coords) || coords.length < 2) return null;
                const streetPart = p.housenumber && p.street ? `${p.housenumber} ${p.street}` : p.street;
                const parts = [p.name, streetPart !== p.name ? streetPart : '', p.district || p.county, p.city || p.state].filter(Boolean);
                const label = Array.from(new Set(parts)).join(', ');
                return label ? { name: label, latitude: coords[1], longitude: coords[0] } : null;
              })
              .filter(Boolean) as Array<{ name: string; latitude: number; longitude: number }>
          );
          if (photonItems.length > 0 && (!isFullCopiedAddress || hasRelevantHit(photonItems))) {
            searchCache.set(cacheKey, { items: photonItems, ts: Date.now() });
            return photonItems;
          }
        }
      } catch {
        // Fallback to Nominatim below
      } finally {
        clearTimeout(timeoutId);
      }
    }

    // 3. Fallback via Nominatim giới hạn viewbox TP.HCM & Khu Công nghệ cao (cũng chạy khi dán địa chỉ dài mà Mapbox/Photon chỉ trả địa danh chung)
    const fallbackItems = mapboxItems.length > 0 ? mapboxItems : photonItems;
    if (allowNominatim || (isFullCopiedAddress && !hasRelevantHit(fallbackItems))) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3500);
      try {
        const osmUrl =
          `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(trimmed)}` +
          `&format=json&countrycodes=vn&limit=5&accept-language=vi&viewbox=${HCM_NOMINATIM_VIEWBOX}` +
          (boundedToHcm ? '&bounded=1' : '');
        const res = await fetch(osmUrl, {
          headers: { 'User-Agent': 'EmergencyDispatchApp/1.0' },
          signal: controller.signal,
        });
        if (res.ok) {
          const list = await res.json();
          const mapped = sortByAnchor(
            list.map((item: any) => ({
              name: item.display_name,
              latitude: parseFloat(item.lat),
              longitude: parseFloat(item.lon),
            }))
          );
          if (mapped.length > 0) {
            searchCache.set(cacheKey, { items: mapped, ts: Date.now() });
            return mapped;
          }
        }
      } catch {
        // ignore
      } finally {
        clearTimeout(timeoutId);
      }
    }

    if (fallbackItems.length > 0) {
      searchCache.set(cacheKey, { items: fallbackItems, ts: Date.now() });
      return fallbackItems;
    }

    return [];
  }

  /**
   * Tìm kiếm khi người dân bấm nút tìm (explicit submit).
   * Thử TP.HCM + Khu CNC trước; nếu không có kết quả mới mở rộng tìm toàn Việt Nam.
   */
  async searchLocationExplicit(
    query: string,
    options?: { proximity?: { latitude: number; longitude: number } }
  ): Promise<Array<{ name: string; latitude: number; longitude: number }>> {
    const hcmResults = await this.searchLocation(query, {
      allowNominatim: true,
      boundedToHcm: true,
      proximity: options?.proximity,
    });
    if (hcmResults.length > 0) return hcmResults;
    return this.searchLocation(query, {
      allowNominatim: true,
      boundedToHcm: false,
      proximity: options?.proximity,
    });
  }

  /**
   * Get high-res static map snapshot image URL from Mapbox
   */
  getStaticMapUrl(params: {
    latitude: number;
    longitude: number;
    zoom?: number;
    width?: number;
    height?: number;
    pinColor?: string;
  }): string {
    const {
      latitude,
      longitude,
      zoom = 15,
      width = 600,
      height = 400,
      pinColor = 'dc2626',
    } = params;

    const pin = `pin-s+${pinColor}(${longitude},${latitude})`;
    return `https://api.mapbox.com/styles/v1/mapbox/streets-v12/static/${pin}/${longitude},${latitude},${zoom},0/${width}x${height}@2x?access_token=${MAPBOX_ACCESS_TOKEN}`;
  }

  /**
   * Get realistic driving route waypoints between two coordinates.
   * Queries Mapbox Directions with seamless OSRM fallback.
   */
  async getRoute(
    origin: { latitude: number; longitude: number },
    destination: { latitude: number; longitude: number }
  ): Promise<RoutePoint[]> {
    const details = await this.getRouteWithDetails(origin, destination);
    return details.points;
  }

  /**
   * Ưu tiên lấy tuyến đường bộ từ Backend (`GET /api/dispatch/assignments/{id}/route`) vì BE tự tránh
   * điểm ùn tắc đã xác nhận và trả `reroutedAroundTrafficJam` / `trafficJamsOnRoute`.
   * Lỗi mạng hoặc tuyến xấp xỉ -> dự phòng `getRouteWithDetails`.
   */
  async getAssignmentRouteWithDetails(
    assignmentId: string | undefined,
    origin: { latitude: number; longitude: number },
    destination: { latitude: number; longitude: number }
  ): Promise<RouteDetailResult> {
    if (assignmentId && UUID_RE.test(assignmentId)) {
      try {
        const res = await apiService.get<BackendApiResponse<AssignmentRouteDto>>(
          Endpoints.DISPATCH.ASSIGNMENT_ROUTE(assignmentId),
          {
            params: {
              fromLat: origin.latitude,
              fromLng: origin.longitude,
            },
          }
        );
        const dto = res?.success ? res.data : undefined;
        if (dto && !dto.isApproximate && Array.isArray(dto.points) && dto.points.length >= 2) {
          return {
            points: dto.points.map((p) => ({ latitude: p.latitude, longitude: p.longitude })),
            distanceKm: Math.round((dto.distanceKm || 0) * 10) / 10,
            durationMinutes: Math.max(1, Math.round(dto.durationMinutes || 1)),
            reroutedAroundTrafficJam: dto.reroutedAroundTrafficJam,
            trafficJamsOnRoute: dto.trafficJamsOnRoute,
          };
        }
      } catch {
        // Fallback below
      }
    }
    return this.getRouteWithDetails(origin, destination);
  }

  /**
   * Get driving route with realistic points, distance (km) and ETA (minutes)
   */
  async getRouteWithDetails(
    origin: { latitude: number; longitude: number },
    destination: { latitude: number; longitude: number }
  ): Promise<RouteDetailResult> {
    const cacheKey = `${origin.latitude.toFixed(4)},${origin.longitude.toFixed(4)}->${destination.latitude.toFixed(4)},${destination.longitude.toFixed(4)}`;
    const cached = routeCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < ROUTE_CACHE_TTL_MS) {
      return cached.result;
    }

    // 1. Try Mapbox Directions API (with 2.5s timeout + exclude confirmed traffic jams)
    if (MAPBOX_ACCESS_TOKEN && !MAPBOX_ACCESS_TOKEN.includes('dummy')) {
      try {
        const avoidPoints = await getTrafficAvoidPoints();
        const activeAvoid = avoidPoints
          .filter(
            (p) =>
              approxMetersBetween(p.latitude, p.longitude, origin.latitude, origin.longitude) >= AVOID_MIN_ENDPOINT_METERS &&
              approxMetersBetween(p.latitude, p.longitude, destination.latitude, destination.longitude) >= AVOID_MIN_ENDPOINT_METERS
          )
          .slice(0, MAPBOX_MAX_EXCLUDE_POINTS);
        const excludeParam =
          activeAvoid.length > 0
            ? `&exclude=${encodeURIComponent(activeAvoid.map((p) => `point(${p.longitude} ${p.latitude})`).join(','))}`
            : '';

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 2500);
        const mapboxDirUrl = `https://api.mapbox.com/directions/v5/mapbox/driving/${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}?geometries=geojson&overview=full${excludeParam}&access_token=${MAPBOX_ACCESS_TOKEN}`;
        const res = await fetch(mapboxDirUrl, { signal: controller.signal });
        clearTimeout(timeoutId);
        if (res.ok) {
          const data = await res.json();
          if (data.routes && data.routes.length > 0) {
            const route = data.routes[0];
            const coords = route.geometry.coordinates;
            const result: RouteDetailResult = {
              points: coords.map(([lng, lat]: [number, number]) => ({
                latitude: lat,
                longitude: lng,
              })),
              distanceKm: Math.round((route.distance / 1000) * 10) / 10,
              durationMinutes: Math.max(1, Math.round(route.duration / 60)),
            };
            routeCache.set(cacheKey, { result, timestamp: Date.now() });
            return result;
          }
        }
      } catch {
        // Fallback below
      }
    }

    // 2. Fallback via OSRM (with 2.5s timeout)
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2500);
      const url = `https://router.project-osrm.org/route/v1/driving/${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}?overview=full&geometries=geojson`;
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timeoutId);
      if (res.ok) {
        const data = await res.json();
        if (data.routes && data.routes.length > 0) {
          const route = data.routes[0];
          const coords = route.geometry.coordinates;
          const result: RouteDetailResult = {
            points: coords.map(([lng, lat]: [number, number]) => ({
              latitude: lat,
              longitude: lng,
            })),
            distanceKm: Math.round((route.distance / 1000) * 10) / 10,
            durationMinutes: Math.max(1, Math.round(route.duration / 60)),
          };
          routeCache.set(cacheKey, { result, timestamp: Date.now() });
          return result;
        }
      }
    } catch {
      // Fallback below
    }

    // Straight-line haversine fallback
    const dLat = ((destination.latitude - origin.latitude) * Math.PI) / 180;
    const dLon = ((destination.longitude - origin.longitude) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((origin.latitude * Math.PI) / 180) *
        Math.cos((destination.latitude * Math.PI) / 180) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const straightKm = Math.round(6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
    const result: RouteDetailResult = {
      points: [origin, destination],
      distanceKm: straightKm || 2.4,
      durationMinutes: Math.max(1, Math.round((straightKm / 35) * 60)) || 5,
      isApproximate: true,
    };
    return result;
  }
}

export interface RouteDetailResult {
  points: RoutePoint[];
  distanceKm: number;
  durationMinutes: number;
  isApproximate?: boolean;
  reroutedAroundTrafficJam?: boolean;
  trafficJamsOnRoute?: number;
}

export const isValidVietnamRoute = (points?: RoutePoint[]): boolean => {
  if (!points || points.length === 0) return false;
  const first = points[0];
  const last = points[points.length - 1];
  const inVn = (p: RoutePoint) =>
    p.latitude >= 8.0 && p.latitude <= 24.5 && p.longitude >= 102.0 && p.longitude <= 111.0;
  return inVn(first) && inVn(last);
};

export const mapboxService = new MapboxService();

