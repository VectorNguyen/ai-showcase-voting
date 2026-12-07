import {
  DEFAULT_FPT_CAMPUS_LAT,
  DEFAULT_FPT_CAMPUS_LNG,
  DEFAULT_FPT_CAMPUS_RADIUS_M,
} from "./geofence.js";

export interface AppConfig {
  port: number;
  nodeEnv: string;
  dbPath: string;
  googleSheetCsvUrl: string;
  adminUsername: string;
  adminPassword: string;
  sessionSecret: string;
  cookieSecure: boolean;
  ipHashSalt: string;
  rateLimitVerifyMax: number;
  rateLimitVoteMax: number;
  rateLimitWindowMs: number;
  cacheTtlMs: number;
  initialVotingOpen: boolean;
  campusLat: number;
  campusLng: number;
  campusRadiusMeters: number;
  requireCampusLocation: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return {
    port: Number(env.PORT ?? 4000),
    nodeEnv: env.NODE_ENV ?? "development",
    dbPath: env.DB_PATH ?? "./data/voting.db",
    googleSheetCsvUrl:
      env.GOOGLE_SHEET_CSV_URL ??
      "https://docs.google.com/spreadsheets/d/10jBJAt68jSR1cXLyDQuTV93GTu0tZ_9CfXqbzLTCAVg/export?format=csv&gid=0",
    adminUsername: env.ADMIN_USERNAME ?? "admin",
    adminPassword: env.ADMIN_PASSWORD ?? "admin123456",
    sessionSecret:
      env.SESSION_SECRET ??
      "ai-thuc-chien-voting-dev-secret-key-please-override-in-prod-32",
    cookieSecure: env.COOKIE_SECURE === "true",
    ipHashSalt: env.IP_HASH_SALT ?? "ai-thuc-chien-2026-ip-salt",
    rateLimitVerifyMax: Number(env.RATE_LIMIT_VERIFY_MAX ?? 25),
    rateLimitVoteMax: Number(env.RATE_LIMIT_VOTE_MAX ?? 15),
    rateLimitWindowMs: Number(env.RATE_LIMIT_WINDOW_MS ?? 60_000),
    cacheTtlMs: Number(env.CACHE_TTL_MS ?? 60_000),
    initialVotingOpen: env.INITIAL_VOTING_OPEN !== "false",
    campusLat: Number(env.FPT_CAMPUS_LAT ?? DEFAULT_FPT_CAMPUS_LAT),
    campusLng: Number(env.FPT_CAMPUS_LNG ?? DEFAULT_FPT_CAMPUS_LNG),
    campusRadiusMeters: Number(env.FPT_CAMPUS_RADIUS_M ?? DEFAULT_FPT_CAMPUS_RADIUS_M),
    requireCampusLocation: env.REQUIRE_CAMPUS_LOCATION !== "false",
  };
}
