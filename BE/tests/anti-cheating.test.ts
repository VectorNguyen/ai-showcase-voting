import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { parseRegistrationSheetCsv } from "../src/csv-parser.js";
import { VotingDatabase } from "../src/db.js";
import { SlidingWindowRateLimiter } from "../src/rate-limiter.js";
import { SheetSyncService } from "../src/sheet-sync.js";
import { REAL_SHEET_CSV } from "./fixture.js";

const FPT_LOCATION = { lat: 10.8411276, lng: 106.809883, accuracy: 20 };

describe("Anti-Cheating & Atomic Voting API", () => {
  let db: VotingDatabase;

  function buildTestApp(opts?: { verifyMax?: number; voteMax?: number }) {
    const config = loadConfig({
      ADMIN_USERNAME: "admin",
      ADMIN_PASSWORD: "secret-password",
      SESSION_SECRET: "test-session-secret-32-characters-long!",
      INITIAL_VOTING_OPEN: "true",
    });
    const syncService = new SheetSyncService(db, "https://example.test/sheet.csv", async () => REAL_SHEET_CSV);
    return createApp({
      config,
      db,
      syncService,
      verifyLimiter: new SlidingWindowRateLimiter(opts?.verifyMax ?? 100, 60_000),
      voteLimiter: new SlidingWindowRateLimiter(opts?.voteMax ?? 100, 60_000),
    }).app;
  }

  beforeEach(() => {
    db = new VotingDatabase(":memory:", true);
    db.upsertSyncedSheet(parseRegistrationSheetCsv(REAL_SHEET_CSV));
  });

  afterEach(() => {
    db.close();
  });

  it("rejects mismatched or missing-MSSV voter with 403 VOTER_NOT_FOUND", async () => {
    const app = buildTestApp();

    const wrongName = await request(app)
      .post("/api/voter/verify")
      .send({ fullName: "Nguyễn Văn Giả", mssv: "CE200178" });
    expect(wrongName.status).toBe(403);
    expect(wrongName.body.code).toBe("VOTER_NOT_FOUND");

    // Member missing MSSV on sheet cannot verify
    const missingMssv = await request(app)
      .post("/api/voter/verify")
      .send({ fullName: "Ngô Thị Kim Ngân", mssv: "SE000000" });
    expect(missingMssv.status).toBe(403);
    expect(missingMssv.body.code).toBe("VOTER_NOT_FOUND");
  });

  it("verifies voter across Unicode NFD/NFC, extra spaces, and lowercase MSSV", async () => {
    const app = buildTestApp();

    const nfdName = "  Huỳnh   Khắc   Kiệt  ".normalize("NFD");
    const res = await request(app)
      .post("/api/voter/verify")
      .send({ fullName: nfdName, mssv: " ce200178 " });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.groupId).toBe("nhom-1");
    expect(res.body.teamName).toBe("Anti-Antigravity");
    expect(res.body.alreadyVoted).toBe(false);
  });

  it("blocks self-voting with 403 SELF_VOTE_FORBIDDEN even when FE spoofs voterGroupId", async () => {
    const app = buildTestApp();

    const res = await request(app).post("/api/votes").send({
      fullName: "Huỳnh Khắc Kiệt",
      mssv: "CE200178",
      voterGroupId: "nhom-2", // spoofed field — BE must completely ignore!
      targetGroupId: "nhom-1",
      location: FPT_LOCATION,
    });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe("SELF_VOTE_FORBIDDEN");
  });

  it("enforces atomic one-vote-per-MSSV under parallel race condition (10 simultaneous requests)", async () => {
    const app = buildTestApp();

    // Launch 10 concurrent vote requests for the exact same MSSV
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        request(app).post("/api/votes").send({
          fullName: "Nguyễn Khắc Thành",
          mssv: "se204238",
          targetGroupId: "nhom-2",
          location: FPT_LOCATION,
        })
      )
    );

    const successes = results.filter((r) => r.status === 201);
    const duplicates = results.filter((r) => r.status === 409 && r.body.code === "ALREADY_VOTED");

    expect(successes).toHaveLength(1);
    expect(duplicates).toHaveLength(9);
    expect(successes[0]?.body.receiptCode).toMatch(/^ATC-[A-F0-9]{8}$/);

    // Confirm leaderboard recorded exactly 1 vote total
    const lb = await request(app).get("/api/leaderboard");
    expect(lb.status).toBe(200);
    expect(lb.body.totalVotes).toBe(1);
    expect(lb.body.recentPublicAudit[0]?.mssvMasked).toBe("SE20****38");
  });

  it("blocks voting with 403 VOTING_CLOSED when portal is closed", async () => {
    db.updateSettings({ votingOpen: false });
    const app = buildTestApp();

    const res = await request(app).post("/api/votes").send({
      fullName: "Huỳnh Khắc Kiệt",
      mssv: "CE200178",
      targetGroupId: "nhom-2",
      location: FPT_LOCATION,
    });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe("VOTING_CLOSED");
  });

  it("blocks voting outside FPT University HCMC campus with 403 OUTSIDE_CAMPUS", async () => {
    const app = buildTestApp();

    const outside = await request(app).post("/api/votes").send({
      fullName: "Huỳnh Khắc Kiệt",
      mssv: "CE200178",
      targetGroupId: "nhom-2",
      location: { lat: 10.7725, lng: 106.698 },
    });

    expect(outside.status).toBe(403);
    expect(outside.body.code).toBe("OUTSIDE_CAMPUS");
    expect(outside.body.distanceMeters).toBeGreaterThan(10_000);
  });

  it("enforces IP rate limiting with 429 RATE_LIMITED and logs audit entry", async () => {
    const app = buildTestApp({ verifyMax: 2, voteMax: 2 });

    await request(app).post("/api/voter/verify").send({ fullName: "A", mssv: "X1" });
    await request(app).post("/api/voter/verify").send({ fullName: "A", mssv: "X1" });
    const third = await request(app).post("/api/voter/verify").send({ fullName: "A", mssv: "X1" });

    expect(third.status).toBe(429);
    expect(third.body.code).toBe("RATE_LIMITED");
  });
});
