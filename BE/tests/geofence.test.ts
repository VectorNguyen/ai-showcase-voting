import { describe, expect, it } from "vitest";
import {
  checkCampusGeofence,
  DEFAULT_FPT_CAMPUS_LAT,
  DEFAULT_FPT_CAMPUS_LNG,
  DEFAULT_FPT_CAMPUS_RADIUS_M,
  haversineDistanceMeters,
} from "../src/geofence.js";

const cfg = {
  campusLat: DEFAULT_FPT_CAMPUS_LAT,
  campusLng: DEFAULT_FPT_CAMPUS_LNG,
  campusRadiusMeters: DEFAULT_FPT_CAMPUS_RADIUS_M,
  requireCampusLocation: true,
};

describe("FPT University HCMC campus geofence", () => {
  it("allows coordinates right at FPT University HCMC (Saigon Hi-Tech Park)", () => {
    const res = checkCampusGeofence(
      { lat: DEFAULT_FPT_CAMPUS_LAT, lng: DEFAULT_FPT_CAMPUS_LNG },
      cfg
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.distanceMeters).toBe(0);
  });

  it("allows coordinates ~150m inside the 500m campus radius", () => {
    const res = checkCampusGeofence(
      { lat: DEFAULT_FPT_CAMPUS_LAT + 0.001, lng: DEFAULT_FPT_CAMPUS_LNG + 0.0005 },
      cfg
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.distanceMeters).toBeLessThan(DEFAULT_FPT_CAMPUS_RADIUS_M);
  });

  it("rejects missing coordinates with LOCATION_REQUIRED (403)", () => {
    const res = checkCampusGeofence(undefined, cfg);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("LOCATION_REQUIRED");
      expect(res.status).toBe(403);
    }
  });

  it("rejects coordinates outside Saigon Hi-Tech Park (e.g. District 1) with OUTSIDE_CAMPUS (403)", () => {
    const dist = haversineDistanceMeters(10.7725, 106.698, cfg.campusLat, cfg.campusLng);
    expect(dist).toBeGreaterThan(10_000);

    const res = checkCampusGeofence({ lat: 10.7725, lng: 106.698 }, cfg);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("OUTSIDE_CAMPUS");
      expect(res.status).toBe(403);
      expect(res.distanceMeters).toBe(dist);
    }
  });

  it("bypasses check cleanly when requireCampusLocation is false", () => {
    const res = checkCampusGeofence(undefined, { ...cfg, requireCampusLocation: false });
    expect(res.ok).toBe(true);
  });
});
