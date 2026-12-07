import cookieParser from "cookie-parser";
import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import {
  clearAdminSessionCookie,
  getAdminSession,
  setAdminSessionCookie,
  verifyAdminCredentials,
} from "./auth.js";
import type { AppConfig } from "./config.js";
import type { VotingDatabase } from "./db.js";
import { checkCampusGeofence } from "./geofence.js";
import { hashIp, validateDemoUrl } from "./normalizer.js";
import { SlidingWindowRateLimiter } from "./rate-limiter.js";
import { buildReportFilename, generateHtmlReport } from "./report.js";
import type { SheetSyncService } from "./sheet-sync.js";

const VerifyVoterSchema = z.object({
  fullName: z.string().trim().min(1, "Vui lòng nhập Họ và tên").max(120),
  mssv: z.string().trim().min(1, "Vui lòng nhập MSSV").max(32),
});

const LocationSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  accuracy: z.number().finite().nonnegative().optional(),
});

const CastVoteSchema = z.object({
  fullName: z.string().trim().min(1, "Vui lòng nhập Họ và tên").max(120),
  mssv: z.string().trim().min(1, "Vui lòng nhập MSSV").max(32),
  targetGroupId: z.string().trim().min(1, "Vui lòng chọn nhóm bình chọn").max(64),
  location: LocationSchema.optional(),
});

const AdminLoginSchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(128),
});

const AdminSettingsSchema = z
  .object({
    votingOpen: z.boolean().optional(),
    hideResults: z.boolean().optional(),
  })
  .refine((v) => v.votingOpen !== undefined || v.hideResults !== undefined, {
    message: "Cần cung cấp ít nhất một thiết lập cần cập nhật",
  });

const AdminGroupPatchSchema = z.object({
  demoUrl: z.string().max(500).optional(),
  topic: z.string().max(240).optional(),
  description: z.string().max(1000).optional(),
});

interface CacheBox<T> {
  value: T;
  expiresAt: number;
}

export interface AppDependencies {
  config: AppConfig;
  db: VotingDatabase;
  syncService: SheetSyncService;
  verifyLimiter?: SlidingWindowRateLimiter;
  voteLimiter?: SlidingWindowRateLimiter;
}

function extractClientIp(req: Request): string {
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim() !== "") {
    return xff.split(",")[0]?.trim() || "127.0.0.1";
  }
  return req.ip || req.socket.remoteAddress || "127.0.0.1";
}

export function createApp(deps: AppDependencies): {
  app: express.Express;
  invalidateCache: () => void;
  broadcastLeaderboard: () => void;
} {
  const { config, db, syncService } = deps;
  const verifyLimiter =
    deps.verifyLimiter ??
    new SlidingWindowRateLimiter(config.rateLimitVerifyMax, config.rateLimitWindowMs);
  const voteLimiter =
    deps.voteLimiter ??
    new SlidingWindowRateLimiter(config.rateLimitVoteMax, config.rateLimitWindowMs);

  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "64kb" }));
  app.use(cookieParser());

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    next();
  });

  // Short TTL read cache for GET /api/groups
  let groupsCache: CacheBox<unknown> | null = null;
  const invalidateCache = (): void => {
    groupsCache = null;
  };

  // SSE clients for real-time leaderboard updates
  const sseClients = new Set<Response>();
  const broadcastLeaderboard = (): void => {
    if (sseClients.size === 0) return;
    const payload = JSON.stringify(db.getLeaderboard(false));
    const frame = `event: leaderboard\ndata: ${payload}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(frame);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  // Admin auth guard
  const requireAdmin = (req: Request, res: Response, next: NextFunction): void => {
    const session = getAdminSession(req, config);
    if (!session.authenticated) {
      res.status(401).json({
        code: "UNAUTHORIZED",
        message: "Phiên quản trị không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.",
      });
      return;
    }
    next();
  };

  // 1. Health Check
  app.get("/api/health", (_req, res) => {
    const settings = db.getSettings();
    const stats = db.getStats();
    res.json({
      status: "ok",
      votingOpen: settings.votingOpen,
      hideResults: settings.hideResults,
      lastSyncedAt: settings.lastSyncedAt,
      stats,
    });
  });

  // 2. Public Groups + Stats + Settings (cached 60s, supports ?refresh=1 & 3-min auto-sync)
  let lastPublicSheetSyncMs = 0;
  app.get("/api/groups", async (req, res) => {
    const now = Date.now();
    const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";

    const settingsBefore = db.getSettings();
    const lastSyncedMs = settingsBefore.lastSyncedAt ? Date.parse(settingsBefore.lastSyncedAt) : 0;
    const isStale = !lastSyncedMs || now - lastSyncedMs > 180_000;
    const canSyncNow = now - lastPublicSheetSyncMs > 30_000;

    if ((forceRefresh && canSyncNow) || (isStale && canSyncNow)) {
      lastPublicSheetSyncMs = now;
      try {
        await syncService.syncNow();
        invalidateCache();
      } catch {
        // Fallback cleanly to current DB state if Google Sheet is temporarily unreachable
      }
    }

    if (!forceRefresh && groupsCache && groupsCache.expiresAt > now) {
      res.setHeader("X-Cache", "HIT");
      res.json(groupsCache.value);
      return;
    }
    const settings = db.getSettings();
    const stats = db.getStats();
    const groups = db.getGroups(false);
    const payload = {
      votingOpen: settings.votingOpen,
      hideResults: settings.hideResults,
      lastSyncedAt: settings.lastSyncedAt,
      stats,
      groups,
    };
    groupsCache = { value: payload, expiresAt: now + config.cacheTtlMs };
    res.setHeader("X-Cache", "MISS");
    res.json(payload);
  });

  // 3. Verify Voter Identity (Anti-Cheating Layer 1 & 2 preview)
  app.post("/api/voter/verify", (req, res) => {
    const ip = extractClientIp(req);
    const ipHash = hashIp(ip, config.ipHashSalt);
    const userAgent = String(req.headers["user-agent"] ?? "");

    const rl = verifyLimiter.check(`verify:${ip}`);
    if (!rl.allowed) {
      db.recordAudit({
        eventType: "VOTER_VERIFY",
        outcome: "REJECTED",
        errorCode: "RATE_LIMITED",
        ipHash,
        userAgent,
      });
      res.setHeader("Retry-After", String(rl.retryAfterSec));
      res.status(429).json({
        code: "RATE_LIMITED",
        message: `Bạn gửi yêu cầu quá nhanh. Vui lòng thử lại sau ${rl.retryAfterSec} giây.`,
      });
      return;
    }

    const parsed = VerifyVoterSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        code: "INVALID_INPUT",
        message: parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ",
      });
      return;
    }

    const result = db.verifyVoter(parsed.data.fullName, parsed.data.mssv, {
      ipHash,
      userAgent,
    });

    if (!result.ok) {
      res.status(result.status).json({
        code: result.code,
        message: result.message,
      });
      return;
    }

    res.json(result);
  });

  // 4. Cast Vote (Strict Server-Side Anti-Cheating + Atomic SQLite Lock)
  app.post("/api/votes", (req, res) => {
    const ip = extractClientIp(req);
    const ipHash = hashIp(ip, config.ipHashSalt);
    const userAgent = String(req.headers["user-agent"] ?? "");

    const rl = voteLimiter.check(`vote:${ip}`);
    if (!rl.allowed) {
      db.recordAudit({
        eventType: "VOTE_CAST",
        outcome: "REJECTED",
        errorCode: "RATE_LIMITED",
        ipHash,
        userAgent,
      });
      res.setHeader("Retry-After", String(rl.retryAfterSec));
      res.status(429).json({
        code: "RATE_LIMITED",
        message: `Bạn thao tác quá nhanh. Vui lòng thử lại sau ${rl.retryAfterSec} giây.`,
      });
      return;
    }

    const parsed = CastVoteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        code: "INVALID_INPUT",
        message: parsed.error.issues[0]?.message ?? "Thông tin bình chọn không hợp lệ",
      });
      return;
    }

    // Geofence check: must be inside FPT University HCMC (Saigon Hi-Tech Park)
    const geo = checkCampusGeofence(parsed.data.location, config);
    if (!geo.ok) {
      db.recordAudit({
        eventType: "VOTE_CAST",
        outcome: "REJECTED",
        errorCode: geo.code,
        fullNameInput: parsed.data.fullName,
        mssvRaw: parsed.data.mssv,
        targetGroupId: parsed.data.targetGroupId,
        ipHash,
        userAgent,
      });
      res.status(geo.status).json({
        code: geo.code,
        message: geo.message,
        distanceMeters: geo.distanceMeters,
      });
      return;
    }

    // Explicitly only pass fullName, mssv, targetGroupId — ignore any voterGroupId from FE!
    const result = db.castVote(
      parsed.data.fullName,
      parsed.data.mssv,
      parsed.data.targetGroupId,
      { ipHash, userAgent }
    );

    if (!result.ok) {
      res.status(result.status).json({
        code: result.code,
        message: result.message,
        votedAt: result.votedAt,
        votedTeamName: result.votedTeamName,
      });
      return;
    }

    invalidateCache();
    broadcastLeaderboard();
    res.status(201).json(result);
  });

  // 5. Public Leaderboard (Server-Enforced Blind Mode)
  app.get("/api/leaderboard", (_req, res) => {
    res.json(db.getLeaderboard(false));
  });

  // 5b. Realtime SSE Leaderboard Stream
  app.get("/api/leaderboard/stream", (req, res) => {
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    sseClients.add(res);

    // Send initial snapshot immediately
    const initial = JSON.stringify(db.getLeaderboard(false));
    res.write(`event: leaderboard\ndata: ${initial}\n\n`);

    const heartbeat = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch {
        clearInterval(heartbeat);
        sseClients.delete(res);
      }
    }, 20_000);

    req.on("close", () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  // 6. Admin Auth (HttpOnly Cookie)
  app.post("/api/admin/login", (req, res) => {
    const parsed = AdminLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        code: "INVALID_INPUT",
        message: "Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.",
      });
      return;
    }

    const ok = verifyAdminCredentials(parsed.data.username, parsed.data.password, config);
    if (!ok) {
      const ipHash = hashIp(extractClientIp(req), config.ipHashSalt);
      db.recordAudit({
        eventType: "ADMIN_LOGIN",
        outcome: "REJECTED",
        errorCode: "INVALID_CREDENTIALS",
        fullNameInput: parsed.data.username,
        ipHash,
        userAgent: String(req.headers["user-agent"] ?? ""),
      });
      res.status(401).json({
        code: "INVALID_CREDENTIALS",
        message: "Sai tên đăng nhập hoặc mật khẩu quản trị.",
      });
      return;
    }

    setAdminSessionCookie(res, parsed.data.username.trim(), config);
    res.json({ authenticated: true, username: parsed.data.username.trim() });
  });

  app.post("/api/admin/logout", (_req, res) => {
    clearAdminSessionCookie(res, config);
    res.json({ authenticated: false });
  });

  app.get("/api/admin/session", (req, res) => {
    const session = getAdminSession(req, config);
    res.json(session);
  });

  // 7. Admin Dashboard Overview (always includes real vote counts even in Blind Mode)
  app.get("/api/admin/overview", requireAdmin, (_req, res) => {
    const settings = db.getSettings();
    const stats = db.getStats();
    const groups = db.getGroups(true);
    const leaderboard = db.getLeaderboard(true);
    const { fraudStats } = db.getAdminAuditLogs({ limit: 1 });
    res.json({
      settings,
      stats,
      groups,
      leaderboard,
      fraudStats,
    });
  });

  // 8. Admin Sync Google Sheet
  app.post("/api/admin/sync-sheet", requireAdmin, async (req, res) => {
    try {
      const summary = await syncService.syncNow();
      invalidateCache();
      broadcastLeaderboard();

      db.recordAudit({
        eventType: "ADMIN_SYNC_SHEET",
        outcome: "SUCCESS",
        ipHash: hashIp(extractClientIp(req), config.ipHashSalt),
        userAgent: String(req.headers["user-agent"] ?? ""),
      });

      res.json(summary);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Lỗi đồng bộ Google Sheet";
      res.status(502).json({
        code: "SHEET_SYNC_FAILED",
        message: `Không thể đồng bộ Google Sheet (dữ liệu cũ vẫn được bảo toàn): ${message}`,
      });
    }
  });

  // 9. Admin Settings (Open/Close Portal, Blind Mode)
  app.patch("/api/admin/settings", requireAdmin, (req, res) => {
    const parsed = AdminSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        code: "INVALID_INPUT",
        message: parsed.error.issues[0]?.message ?? "Thiết lập không hợp lệ",
      });
      return;
    }

    const updated = db.updateSettings(parsed.data);
    invalidateCache();
    broadcastLeaderboard();

    db.recordAudit({
      eventType: "ADMIN_UPDATE_SETTINGS",
      outcome: "SUCCESS",
      ipHash: hashIp(extractClientIp(req), config.ipHashSalt),
      userAgent: String(req.headers["user-agent"] ?? ""),
    });

    res.json(updated);
  });

  // 10. Admin Update Group Metadata (Demo URL, Topic, Description)
  app.patch("/api/admin/groups/:id", requireAdmin, (req, res) => {
    const groupId = String(req.params.id ?? "").trim();
    const parsed = AdminGroupPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        code: "INVALID_INPUT",
        message: parsed.error.issues[0]?.message ?? "Dữ liệu cập nhật không hợp lệ",
      });
      return;
    }

    let safeDemoUrl: string | undefined;
    if (parsed.data.demoUrl !== undefined) {
      const urlCheck = validateDemoUrl(parsed.data.demoUrl);
      if (!urlCheck.ok) {
        res.status(400).json({
          code: "INVALID_DEMO_URL",
          message: urlCheck.error,
        });
        return;
      }
      safeDemoUrl = urlCheck.value;
    }

    const updated = db.updateGroupMetadata(groupId, {
      demoUrl: safeDemoUrl,
      topic: parsed.data.topic,
      description: parsed.data.description,
    });

    if (!updated) {
      res.status(404).json({
        code: "GROUP_NOT_FOUND",
        message: "Không tìm thấy nhóm cần cập nhật.",
      });
      return;
    }

    invalidateCache();
    broadcastLeaderboard();
    res.json(updated);
  });

  // 11. Admin Audit Logs & Anti-Cheating Stats
  app.get("/api/admin/audit-logs", requireAdmin, (req, res) => {
    const outcome = typeof req.query.outcome === "string" ? req.query.outcome : undefined;
    const errorCode = typeof req.query.errorCode === "string" ? req.query.errorCode : undefined;
    const limitRaw = typeof req.query.limit === "string" ? Number.parseInt(req.query.limit, 10) : 150;
    const limit = Number.isFinite(limitRaw) ? limitRaw : 150;

    res.json(db.getAdminAuditLogs({ outcome, errorCode, limit }));
  });

  // 12. Admin Export HTML Gala Report (supports ?preview=1 inline view or attachment download)
  app.get("/api/admin/report.html", requireAdmin, (req, res) => {
    const html = generateHtmlReport(db, { sheetUrl: config.googleSheetCsvUrl });
    const filename = buildReportFilename();
    const isPreview = req.query.preview === "1" || req.query.preview === "true";
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `${isPreview ? "inline" : "attachment"}; filename="${filename}"`
    );
    res.send(html);
  });

  return { app, invalidateCache, broadcastLeaderboard };
}
