import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { checkCampusGeofence } from "@/lib/geofence";
import {
  buildGroupsAndStats,
  buildLeaderboard,
  castVote,
  generateStandaloneHtmlReport,
  getAdminAuditLogs,
  recordAudit,
  syncSheetNow,
  updateGroupOverride,
  updateSettings,
  verifyVoter,
} from "@/lib/server/blob-store";
import {
  ADMIN_COOKIE_NAME,
  buildReportFilename,
  getServerConfig,
  hashIp,
  SESSION_TTL_SEC,
  signAdminToken,
  validateDemoUrl,
  verifyAdminCredentials,
  verifyAdminToken,
} from "@/lib/server/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VerifySchema = z.object({
  fullName: z.string().trim().min(1, "Vui lòng nhập Họ và tên").max(120),
  mssv: z.string().trim().min(1, "Vui lòng nhập MSSV").max(32),
});

const LocationSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  accuracy: z.number().finite().nonnegative().optional(),
});

const VoteSchema = z.object({
  fullName: z.string().trim().min(1, "Vui lòng nhập Họ và tên").max(120),
  mssv: z.string().trim().min(1, "Vui lòng nhập MSSV").max(32),
  targetGroupId: z.string().trim().min(1, "Vui lòng chọn nhóm bình chọn").max(64),
  location: LocationSchema.optional(),
});

const LoginSchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(128),
});

const SettingsSchema = z
  .object({
    votingOpen: z.boolean().optional(),
    hideResults: z.boolean().optional(),
  })
  .refine((v) => v.votingOpen !== undefined || v.hideResults !== undefined);

const GroupPatchSchema = z.object({
  demoUrl: z.string().max(500).optional(),
  topic: z.string().max(240).optional(),
  description: z.string().max(1000).optional(),
});

// Simple per-instance sliding-window rate limiter & sheet sync throttle
const buckets = new Map<string, number[]>();
let lastPublicSheetSyncMs = 0;
function checkRateLimit(key: string, max: number, windowMs = 60_000): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const list = (buckets.get(key) ?? []).filter((t) => t > cutoff);
  if (list.length >= max) {
    buckets.set(key, list);
    const oldest = list[0] ?? now;
    return { allowed: false, retryAfterSec: Math.ceil(Math.max(1000, oldest + windowMs - now) / 1000) };
  }
  list.push(now);
  buckets.set(key, list);
  return { allowed: true, retryAfterSec: 0 };
}

function getClientMeta(req: NextRequest) {
  const cfg = getServerConfig();
  const xff = req.headers.get("x-forwarded-for");
  const ip = xff?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "127.0.0.1";
  return {
    ip,
    ipHash: hashIp(ip, cfg.ipHashSalt),
    userAgent: req.headers.get("user-agent") || "",
  };
}

function getSession(req: NextRequest) {
  const token = req.cookies.get(ADMIN_COOKIE_NAME)?.value;
  return verifyAdminToken(token);
}

function unauthorized() {
  return NextResponse.json(
    { code: "UNAUTHORIZED", message: "Phiên quản trị không hợp lệ hoặc đã hết hạn." },
    { status: 401 }
  );
}

type RouteContext = { params: Promise<{ path: string[] }> };

export async function GET(req: NextRequest, context: RouteContext) {
  const { path } = await context.params;
  const route = `/${path.join("/")}`;

  try {
    if (route === "/health") {
      const { settings, stats } = await buildGroupsAndStats(false);
      return NextResponse.json({
        status: "ok",
        storage: process.env.BLOB_READ_WRITE_TOKEN ? "vercel-blob-private" : "memory",
        votingOpen: settings.votingOpen,
        hideResults: settings.hideResults,
        lastSyncedAt: settings.lastSyncedAt,
        stats,
      });
    }

    if (route === "/groups") {
      const forceRefresh =
        req.nextUrl.searchParams.get("refresh") === "1" ||
        req.nextUrl.searchParams.get("refresh") === "true";
      const now = Date.now();
      const initial = await buildGroupsAndStats(false);
      const lastSyncedMs = initial.settings.lastSyncedAt
        ? Date.parse(initial.settings.lastSyncedAt)
        : 0;
      const isStale = !lastSyncedMs || now - lastSyncedMs > 180_000;
      const canSyncNow = now - lastPublicSheetSyncMs > 30_000;

      if ((forceRefresh && canSyncNow) || (isStale && canSyncNow)) {
        lastPublicSheetSyncMs = now;
        try {
          await syncSheetNow();
        } catch {
          // Keep existing data if Google Sheet is temporarily unavailable
        }
      }

      const { settings, stats, groups } = await buildGroupsAndStats(false);
      return NextResponse.json({
        votingOpen: settings.votingOpen,
        hideResults: settings.hideResults,
        lastSyncedAt: settings.lastSyncedAt,
        stats,
        groups,
      });
    }

    if (route === "/leaderboard") {
      return NextResponse.json(await buildLeaderboard(false));
    }

    if (route === "/leaderboard/stream") {
      const snapshot = await buildLeaderboard(false);
      const body = `event: leaderboard\ndata: ${JSON.stringify(snapshot)}\n\n`;
      return new NextResponse(body, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
        },
      });
    }

    if (route === "/admin/session") {
      return NextResponse.json(getSession(req));
    }

    if (route === "/admin/overview") {
      if (!getSession(req).authenticated) return unauthorized();
      const [{ settings, stats, groups }, leaderboard, { fraudStats }] = await Promise.all([
        buildGroupsAndStats(true),
        buildLeaderboard(true),
        getAdminAuditLogs({ limit: 1 }),
      ]);
      return NextResponse.json({ settings, stats, groups, leaderboard, fraudStats });
    }

    if (route === "/admin/audit-logs") {
      if (!getSession(req).authenticated) return unauthorized();
      const sp = req.nextUrl.searchParams;
      const outcome = sp.get("outcome") ?? undefined;
      const errorCode = sp.get("errorCode") ?? undefined;
      const limitRaw = sp.get("limit") ? Number.parseInt(sp.get("limit") ?? "150", 10) : 150;
      return NextResponse.json(
        await getAdminAuditLogs({
          outcome,
          errorCode,
          limit: Number.isFinite(limitRaw) ? limitRaw : 150,
        })
      );
    }

    if (route === "/admin/report.html") {
      if (!getSession(req).authenticated) return unauthorized();
      const html = await generateStandaloneHtmlReport();
      const filename = buildReportFilename();
      const isPreview =
        req.nextUrl.searchParams.get("preview") === "1" ||
        req.nextUrl.searchParams.get("preview") === "true";
      return new NextResponse(html, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Disposition": `${isPreview ? "inline" : "attachment"}; filename="${filename}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    return NextResponse.json({ code: "NOT_FOUND", message: "Endpoint không tồn tại." }, { status: 404 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Lỗi máy chủ nội bộ";
    return NextResponse.json({ code: "INTERNAL_ERROR", message }, { status: 500 });
  }
}

export async function POST(req: NextRequest, context: RouteContext) {
  const { path } = await context.params;
  const route = `/${path.join("/")}`;
  const meta = getClientMeta(req);

  try {
    if (route === "/voter/verify") {
      const rl = checkRateLimit(`verify:${meta.ip}`, 25);
      if (!rl.allowed) {
        await recordAudit({
          eventType: "VOTER_VERIFY",
          outcome: "REJECTED",
          errorCode: "RATE_LIMITED",
          ipHash: meta.ipHash,
          userAgent: meta.userAgent,
        });
        return NextResponse.json(
          { code: "RATE_LIMITED", message: `Quá nhiều yêu cầu. Thử lại sau ${rl.retryAfterSec}s.` },
          { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
        );
      }
      const parsed = VerifySchema.safeParse(await req.json().catch(() => ({})));
      if (!parsed.success) {
        return NextResponse.json(
          { code: "INVALID_INPUT", message: parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" },
          { status: 400 }
        );
      }
      const result = await verifyVoter(parsed.data.fullName, parsed.data.mssv, meta);
      if (!result.ok) {
        return NextResponse.json({ code: result.code, message: result.message }, { status: result.status });
      }
      return NextResponse.json(result);
    }

    if (route === "/votes") {
      const rl = checkRateLimit(`vote:${meta.ip}`, 15);
      if (!rl.allowed) {
        await recordAudit({
          eventType: "VOTE_CAST",
          outcome: "REJECTED",
          errorCode: "RATE_LIMITED",
          ipHash: meta.ipHash,
          userAgent: meta.userAgent,
        });
        return NextResponse.json(
          { code: "RATE_LIMITED", message: `Quá nhiều thao tác. Thử lại sau ${rl.retryAfterSec}s.` },
          { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
        );
      }
      const parsed = VoteSchema.safeParse(await req.json().catch(() => ({})));
      if (!parsed.success) {
        return NextResponse.json(
          { code: "INVALID_INPUT", message: parsed.error.issues[0]?.message ?? "Thông tin không hợp lệ" },
          { status: 400 }
        );
      }
      const cfg = getServerConfig();
      const geo = checkCampusGeofence(parsed.data.location, cfg);
      if (!geo.ok) {
        await recordAudit({
          eventType: "VOTE_CAST",
          outcome: "REJECTED",
          errorCode: geo.code,
          fullNameInput: parsed.data.fullName,
          mssvRaw: parsed.data.mssv,
          targetGroupId: parsed.data.targetGroupId,
          ipHash: meta.ipHash,
          userAgent: meta.userAgent,
        });
        return NextResponse.json(
          { code: geo.code, message: geo.message, distanceMeters: geo.distanceMeters },
          { status: geo.status }
        );
      }
      const result = await castVote(
        parsed.data.fullName,
        parsed.data.mssv,
        parsed.data.targetGroupId,
        meta
      );
      if (!result.ok) {
        return NextResponse.json(
          {
            code: result.code,
            message: result.message,
            votedAt: "votedAt" in result ? result.votedAt : undefined,
            votedTeamName: "votedTeamName" in result ? result.votedTeamName : undefined,
          },
          { status: result.status }
        );
      }
      return NextResponse.json(result, { status: 201 });
    }

    if (route === "/admin/login") {
      const parsed = LoginSchema.safeParse(await req.json().catch(() => ({})));
      if (!parsed.success) {
        return NextResponse.json(
          { code: "INVALID_INPUT", message: "Vui lòng nhập đầy đủ tài khoản và mật khẩu." },
          { status: 400 }
        );
      }
      if (!verifyAdminCredentials(parsed.data.username, parsed.data.password)) {
        await recordAudit({
          eventType: "ADMIN_LOGIN",
          outcome: "REJECTED",
          errorCode: "INVALID_CREDENTIALS",
          fullNameInput: parsed.data.username,
          ipHash: meta.ipHash,
          userAgent: meta.userAgent,
        });
        return NextResponse.json(
          { code: "INVALID_CREDENTIALS", message: "Sai tên đăng nhập hoặc mật khẩu quản trị." },
          { status: 401 }
        );
      }

      const cfg = getServerConfig();
      const token = signAdminToken(parsed.data.username.trim());
      const res = NextResponse.json({
        authenticated: true,
        username: parsed.data.username.trim(),
      });
      res.cookies.set(ADMIN_COOKIE_NAME, token, {
        httpOnly: true,
        sameSite: "lax",
        secure: cfg.cookieSecure,
        path: "/",
        maxAge: SESSION_TTL_SEC,
      });
      return res;
    }

    if (route === "/admin/logout") {
      const cfg = getServerConfig();
      const res = NextResponse.json({ authenticated: false });
      res.cookies.set(ADMIN_COOKIE_NAME, "", {
        httpOnly: true,
        sameSite: "lax",
        secure: cfg.cookieSecure,
        path: "/",
        maxAge: 0,
      });
      return res;
    }

    if (route === "/admin/sync-sheet") {
      if (!getSession(req).authenticated) return unauthorized();
      const summary = await syncSheetNow();
      await recordAudit({
        eventType: "ADMIN_SYNC_SHEET",
        outcome: "SUCCESS",
        ipHash: meta.ipHash,
        userAgent: meta.userAgent,
      });
      return NextResponse.json(summary);
    }

    return NextResponse.json({ code: "NOT_FOUND", message: "Endpoint không tồn tại." }, { status: 404 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Lỗi máy chủ nội bộ";
    return NextResponse.json({ code: "INTERNAL_ERROR", message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, context: RouteContext) {
  const { path } = await context.params;
  const route = `/${path.join("/")}`;
  const meta = getClientMeta(req);

  try {
    if (route === "/admin/settings") {
      if (!getSession(req).authenticated) return unauthorized();
      const parsed = SettingsSchema.safeParse(await req.json().catch(() => ({})));
      if (!parsed.success) {
        return NextResponse.json(
          { code: "INVALID_INPUT", message: "Thiết lập không hợp lệ." },
          { status: 400 }
        );
      }
      const updated = await updateSettings(parsed.data);
      await recordAudit({
        eventType: "ADMIN_UPDATE_SETTINGS",
        outcome: "SUCCESS",
        ipHash: meta.ipHash,
        userAgent: meta.userAgent,
      });
      return NextResponse.json(updated);
    }

    if (path[0] === "admin" && path[1] === "groups" && path[2]) {
      if (!getSession(req).authenticated) return unauthorized();
      const parsed = GroupPatchSchema.safeParse(await req.json().catch(() => ({})));
      if (!parsed.success) {
        return NextResponse.json(
          { code: "INVALID_INPUT", message: "Dữ liệu cập nhật nhóm không hợp lệ." },
          { status: 400 }
        );
      }
      let safeDemoUrl: string | undefined;
      if (parsed.data.demoUrl !== undefined) {
        const check = validateDemoUrl(parsed.data.demoUrl);
        if (!check.ok) {
          return NextResponse.json({ code: "INVALID_DEMO_URL", message: check.error }, { status: 400 });
        }
        safeDemoUrl = check.value;
      }
      const updated = await updateGroupOverride(path[2], {
        demoUrl: safeDemoUrl,
        topic: parsed.data.topic,
        description: parsed.data.description,
      });
      if (!updated) {
        return NextResponse.json({ code: "GROUP_NOT_FOUND", message: "Không tìm thấy nhóm." }, { status: 404 });
      }
      return NextResponse.json(updated);
    }

    return NextResponse.json({ code: "NOT_FOUND", message: "Endpoint không tồn tại." }, { status: 404 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Lỗi máy chủ nội bộ";
    return NextResponse.json({ code: "INTERNAL_ERROR", message }, { status: 500 });
  }
}
