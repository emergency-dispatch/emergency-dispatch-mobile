import * as Location from 'expo-location';
import { mapboxService } from './mapbox.service';

export interface UserCurrentLocation {
  latitude: number;
  longitude: number;
  accuracy?: number;
  address: string;
}

/**
  * Kiểm tra tọa độ có nằm trong lãnh thổ Việt Nam hay không
  * Giúp phát hiện vị trí mặc định từ Android Emulator (Mountain View USA: 37.42, -122.08)
  */
export const isCoordinatesInVietnam = (lat?: number, lng?: number): boolean => {
  if (lat == null || lng == null) return false;
  return lat >= 8.0 && lat <= 24.5 && lng >= 102.0 && lng <= 111.0;
};

export const DEFAULT_VN_LOCATION: UserCurrentLocation = {
  latitude: 10.8415,
  longitude: 106.8098,
  accuracy: 5,
  address: 'FPT Station, Khu Công Nghệ Cao, TP. Thủ Đức, TP.HCM',
};

const withTimeout = <T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> => {
  let timerId: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.catch(() => fallback),
    new Promise<T>((resolve) => {
      timerId = setTimeout(() => resolve(fallback), ms);
    }),
  ]).finally(() => {
    if (timerId) clearTimeout(timerId);
  });
};

class LocationService {
  async requestPermission(): Promise<boolean> {
    try {
      const { status: existing } = await Location.getForegroundPermissionsAsync();
      if (existing === 'granted') return true;
      const { status } = await Location.requestForegroundPermissionsAsync();
      return status === 'granted';
    } catch {
      return false;
    }
  }

  async getCurrentLocation(options?: {
    onCoords?: (coords: { latitude: number; longitude: number; accuracy?: number }) => void;
    forceFresh?: boolean;
    skipAddress?: boolean;
  }): Promise<UserCurrentLocation> {
    try {
      const hasPermission = await withTimeout(this.requestPermission(), 4000, false);
      if (!hasPermission) {
        return DEFAULT_VN_LOCATION;
      }

      // Try quick cached GPS position first (bounded timeout so broken Play Services can't stall startup)
      const lastKnown = await withTimeout(
        Location.getLastKnownPositionAsync({
          maxAge: 180_000,
          requiredAccuracy: 200,
        }),
        1200,
        null
      );
      const validLastKnown =
        lastKnown && isCoordinatesInVietnam(lastKnown.coords.latitude, lastKnown.coords.longitude)
          ? lastKnown
          : null;

      // Nếu vị trí OS vừa cập nhật (<45s) và đủ chính xác (<=100m), dùng ngay (<50ms) trừ khi caller cần fresh GPS (VD: telemetry xe Staff)
      const isFreshLastKnown = Boolean(
        !options?.forceFresh &&
          validLastKnown &&
          typeof validLastKnown.timestamp === 'number' &&
          Date.now() - validLastKnown.timestamp < 45_000 &&
          (validLastKnown.coords.accuracy == null || validLastKnown.coords.accuracy <= 100)
      );

      let position = validLastKnown;
      if (!isFreshLastKnown) {
        // Nếu đã có vị trí gần đây thì đẩy ngay ra UI trong lúc chờ fix mới (tối đa 3.5s; chưa có gì tối đa 5s)
        if (validLastKnown) {
          options?.onCoords?.({
            latitude: validLastKnown.coords.latitude,
            longitude: validLastKnown.coords.longitude,
            accuracy: validLastKnown.coords.accuracy ?? undefined,
          });
        }
        const gpsTimeoutMs = validLastKnown ? 3500 : 5000;
        const fresh = await withTimeout(
          Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.Balanced,
          }),
          gpsTimeoutMs,
          null
        );
        if (fresh) {
          position = fresh;
        }
      }

      if (!position) {
        return DEFAULT_VN_LOCATION;
      }

      let { latitude, longitude, accuracy } = position.coords;

      // Bảo vệ: Nếu vị trí GPS nằm ngoài Việt Nam (ví dụ Android Emulator đang ở Mountain View, Mỹ)
      // thì fallback về trạm FPT Station ở TP.HCM để tránh OSRM vẽ đường 14.500km xuyên lục địa
      if (!isCoordinatesInVietnam(latitude, longitude)) {
        latitude = DEFAULT_VN_LOCATION.latitude;
        longitude = DEFAULT_VN_LOCATION.longitude;
      }

      options?.onCoords?.({ latitude, longitude, accuracy: accuracy ?? undefined });

      const address = options?.skipAddress
        ? ''
        : await mapboxService.reverseGeocode(latitude, longitude);

      return {
        latitude,
        longitude,
        accuracy: accuracy ?? undefined,
        address,
      };
    } catch {
      return DEFAULT_VN_LOCATION;
    }
  }
}

export const locationService = new LocationService();

