import type { GeoCoordinates } from "./geofence";
import type { z } from "zod";
import {
  AdminAuditLogsResponseSchema,
  AdminOverviewSchema,
  AdminSessionSchema,
  AppSettingsSchema,
  CastVoteResponseSchema,
  GroupSchema,
  GroupsResponseSchema,
  LeaderboardResponseSchema,
  SyncSheetResponseSchema,
  VoterVerifyResponseSchema,
} from "./types";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function fetchJson<T>(
  path: string,
  schema: z.ZodType<T>,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  const text = await res.text();
  let json: unknown = {};
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      throw new ApiError(res.status, "INVALID_JSON", "Phản hồi từ máy chủ không hợp lệ.");
    }
  }

  if (!res.ok) {
    const errObj =
      typeof json === "object" && json !== null
        ? (json as { code?: string; message?: string })
        : {};
    throw new ApiError(
      res.status,
      errObj.code ?? "HTTP_ERROR",
      errObj.message ?? `Lỗi máy chủ (${res.status})`
    );
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new ApiError(500, "SCHEMA_MISMATCH", "Dữ liệu máy chủ không khớp định dạng chuẩn.");
  }
  return parsed.data;
}

export const api = {
  getGroups: (refresh = false) =>
    fetchJson(refresh ? "/api/groups?refresh=1" : "/api/groups", GroupsResponseSchema, {
      cache: "no-store",
    }),

  verifyVoter: (fullName: string, mssv: string) =>
    fetchJson("/api/voter/verify", VoterVerifyResponseSchema, {
      method: "POST",
      body: JSON.stringify({ fullName, mssv }),
    }),

  castVote: (
    fullName: string,
    mssv: string,
    targetGroupId: string,
    location?: GeoCoordinates
  ) =>
    fetchJson("/api/votes", CastVoteResponseSchema, {
      method: "POST",
      body: JSON.stringify({ fullName, mssv, targetGroupId, location }),
    }),

  getLeaderboard: () =>
    fetchJson("/api/leaderboard", LeaderboardResponseSchema, { cache: "no-store" }),

  getAdminSession: () =>
    fetchJson("/api/admin/session", AdminSessionSchema, { cache: "no-store" }),

  adminLogin: (username: string, password: string) =>
    fetchJson("/api/admin/login", AdminSessionSchema, {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),

  adminLogout: () =>
    fetchJson("/api/admin/logout", AdminSessionSchema, {
      method: "POST",
    }),

  getAdminOverview: () =>
    fetchJson("/api/admin/overview", AdminOverviewSchema, { cache: "no-store" }),

  adminSyncSheet: () =>
    fetchJson("/api/admin/sync-sheet", SyncSheetResponseSchema, {
      method: "POST",
    }),

  adminUpdateSettings: (patch: { votingOpen?: boolean; hideResults?: boolean }) =>
    fetchJson("/api/admin/settings", AppSettingsSchema, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  adminUpdateGroup: (
    groupId: string,
    patch: { demoUrl?: string; topic?: string; description?: string }
  ) =>
    fetchJson(`/api/admin/groups/${encodeURIComponent(groupId)}`, GroupSchema, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  getAdminAuditLogs: (params?: { outcome?: string; errorCode?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.outcome) qs.set("outcome", params.outcome);
    if (params?.errorCode) qs.set("errorCode", params.errorCode);
    if (params?.limit) qs.set("limit", String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return fetchJson(`/api/admin/audit-logs${suffix}`, AdminAuditLogsResponseSchema, {
      cache: "no-store",
    });
  },
};
