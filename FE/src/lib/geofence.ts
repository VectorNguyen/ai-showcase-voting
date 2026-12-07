// FPT University HCMC — Lô E2a-7, Đường D1, Khu Công nghệ Cao, TP. Thủ Đức, TP.HCM
export const FPT_CAMPUS_LAT = 10.8411276;
export const FPT_CAMPUS_LNG = 106.809883;
export const FPT_CAMPUS_RADIUS_M = 500;

export interface GeoCoordinates {
  lat: number;
  lng: number;
  accuracy?: number;
}

export interface GeofenceConfig {
  campusLat: number;
  campusLng: number;
  campusRadiusMeters: number;
  requireCampusLocation: boolean;
}

export type GeofenceResult =
  | { ok: true; distanceMeters: number }
  | {
      ok: false;
      code: "LOCATION_REQUIRED" | "OUTSIDE_CAMPUS";
      status: 403;
      message: string;
      distanceMeters?: number;
    };

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export function formatDistanceVi(meters: number): string {
  if (meters < 1000) return `${meters}m`;
  return `${(meters / 1000).toFixed(1)}km`;
}

export function checkCampusGeofence(
  location: GeoCoordinates | null | undefined,
  cfg: GeofenceConfig = {
    campusLat: FPT_CAMPUS_LAT,
    campusLng: FPT_CAMPUS_LNG,
    campusRadiusMeters: FPT_CAMPUS_RADIUS_M,
    requireCampusLocation: true,
  }
): GeofenceResult {
  if (!cfg.requireCampusLocation) {
    return { ok: true, distanceMeters: 0 };
  }

  if (
    !location ||
    typeof location.lat !== "number" ||
    typeof location.lng !== "number" ||
    !Number.isFinite(location.lat) ||
    !Number.isFinite(location.lng) ||
    location.lat < -90 ||
    location.lat > 90 ||
    location.lng < -180 ||
    location.lng > 180
  ) {
    return {
      ok: false,
      code: "LOCATION_REQUIRED",
      status: 403,
      message:
        "Vui lòng bật định vị (GPS) tại khu vực ĐH FPT — Khu Công nghệ Cao TP.HCM để thực hiện bình chọn.",
    };
  }

  const dist = haversineDistanceMeters(location.lat, location.lng, cfg.campusLat, cfg.campusLng);
  if (dist > cfg.campusRadiusMeters) {
    return {
      ok: false,
      code: "OUTSIDE_CAMPUS",
      status: 403,
      distanceMeters: dist,
      message: `Bạn đang cách ĐH FPT (Khu Công nghệ Cao TP.HCM) khoảng ${formatDistanceVi(dist)}. Chỉ cho phép bình chọn trong phạm vi ${cfg.campusRadiusMeters}m tại cơ sở.`,
    };
  }

  return { ok: true, distanceMeters: dist };
}
