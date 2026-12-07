import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { parseRegistrationSheetCsv } from "../src/csv-parser.js";
import { VotingDatabase } from "../src/db.js";
import { SheetSyncService } from "../src/sheet-sync.js";
import { REAL_SHEET_CSV } from "./fixture.js";

const FPT_LOCATION = { lat: 10.8411276, lng: 106.809883, accuracy: 20 };

describe("Admin Auth, Sheet Sync Overrides, Blind Mode & Report API", () => {
  let db: VotingDatabase;

  function setup() {
    const config = loadConfig({
      ADMIN_USERNAME: "admin",
      ADMIN_PASSWORD: "super-secret-password",
      SESSION_SECRET: "test-session-secret-32-characters-long!",
      INITIAL_VOTING_OPEN: "true",
    });
    const syncService = new SheetSyncService(db, "https://example.test/sheet.csv", async () => REAL_SHEET_CSV);
    const { app } = createApp({ config, db, syncService });
    return { app };
  }

  beforeEach(() => {
    db = new VotingDatabase(":memory:", true);
    db.upsertSyncedSheet(parseRegistrationSheetCsv(REAL_SHEET_CSV));
  });

  afterEach(() => {
    db.close();
  });

  it("protects /api/admin/* with HttpOnly session cookie", async () => {
    const { app } = setup();

    const unauth = await request(app).get("/api/admin/audit-logs");
    expect(unauth.status).toBe(401);

    const badLogin = await request(app)
      .post("/api/admin/login")
      .send({ username: "admin", password: "wrong" });
    expect(badLogin.status).toBe(401);

    const agent = request.agent(app);
    const login = await agent
      .post("/api/admin/login")
      .send({ username: "admin", password: "super-secret-password" });

    expect(login.status).toBe(200);
    expect(login.body.authenticated).toBe(true);
    const setCookieHeader = login.headers["set-cookie"]?.[0] ?? "";
    expect(setCookieHeader).toContain("voting_admin_session=");
    expect(setCookieHeader).toContain("HttpOnly");
    expect(setCookieHeader).toContain("SameSite=Lax");

    const session = await agent.get("/api/admin/session");
    expect(session.body).toEqual({ authenticated: true, username: "admin" });

    // Logout invalidates cookie
    await agent.post("/api/admin/logout");
    const afterLogout = await agent.get("/api/admin/audit-logs");
    expect(afterLogout.status).toBe(401);
  });

  it("preserves Admin demoUrl & topic overrides across Google Sheet re-sync and rejects XSS URLs", async () => {
    const { app } = setup();
    const agent = request.agent(app);
    await agent
      .post("/api/admin/login")
      .send({ username: "admin", password: "super-secret-password" });

    const xssRes = await agent
      .patch("/api/admin/groups/nhom-1")
      .send({ demoUrl: "javascript:alert(1)" });
    expect(xssRes.status).toBe(400);
    expect(xssRes.body.code).toBe("INVALID_DEMO_URL");

    const patchRes = await agent.patch("/api/admin/groups/nhom-1").send({
      demoUrl: "https://anti-antigravity.vercel.app",
      topic: "Trợ lý học tập AI đa phương thức",
      description: "Hỗ trợ tóm tắt bài giảng & tạo đề luyện tập thông minh.",
    });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.demoUrl).toBe("https://anti-antigravity.vercel.app/");

    // Re-sync Sheet -> overrides MUST remain intact
    const syncRes = await agent.post("/api/admin/sync-sheet");
    expect(syncRes.status).toBe(200);
    expect(syncRes.body.groupCount).toBe(7);
    expect(syncRes.body.warnings).toHaveLength(1);

    const groupsRes = await request(app).get("/api/groups");
    const nhom1 = groupsRes.body.groups.find((g: { id: string }) => g.id === "nhom-1");
    expect(nhom1.demoUrl).toBe("https://anti-antigravity.vercel.app/");
    expect(nhom1.topic).toBe("Trợ lý học tập AI đa phương thức");
  });

  it("enforces Blind Mode on public leaderboard while Admin still sees real counts & HTML report", async () => {
    const { app } = setup();
    const agent = request.agent(app);
    await agent
      .post("/api/admin/login")
      .send({ username: "admin", password: "super-secret-password" });

    // Cast 1 valid vote + 1 blocked self-vote
    await request(app).post("/api/votes").send({
      fullName: "Huỳnh Khắc Kiệt",
      mssv: "CE200178",
      targetGroupId: "nhom-2",
      location: FPT_LOCATION,
    });
    await request(app).post("/api/votes").send({
      fullName: "Nguyễn Văn Minh Tâm",
      mssv: "SE203202",
      targetGroupId: "nhom-2",
      location: FPT_LOCATION,
    });

    // Enable Blind Mode
    const settingsRes = await agent.patch("/api/admin/settings").send({ hideResults: true });
    expect(settingsRes.status).toBe(200);
    expect(settingsRes.body.hideResults).toBe(true);

    // Public leaderboard MUST strip voteCount, rank, percentage, and targetTeamName in public audit
    const pubLb = await request(app).get("/api/leaderboard");
    expect(pubLb.status).toBe(200);
    expect(pubLb.body.hideResults).toBe(true);
    expect(pubLb.body.totalVotes).toBe(1);
    for (const entry of pubLb.body.entries) {
      expect(entry.voteCount).toBeNull();
      expect(entry.rank).toBeNull();
      expect(entry.percentage).toBeNull();
    }
    expect(pubLb.body.recentPublicAudit[0]?.targetTeamName).toBeNull();

    // Admin overview & audit logs still see full details
    const auditRes = await agent.get("/api/admin/audit-logs");
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.fraudStats.byErrorCode.SELF_VOTE_FORBIDDEN).toBe(1);

    const unauthReport = await request(app).get("/api/admin/report.html");
    expect(unauthReport.status).toBe(401);

    const reportRes = await agent.get("/api/admin/report.html");
    expect(reportRes.status).toBe(200);
    expect(reportRes.headers["content-type"]).toContain("text/html; charset=utf-8");
    expect(reportRes.headers["content-disposition"]).toMatch(
      /^attachment; filename="ai-modern-voting-report-\d{8}-\d{4}\.html"$/
    );
    expect(reportRes.text).toContain("Báo Cáo Kết Quả Bình Chọn Sản Phẩm Web");
    expect(reportRes.text).toContain("Sân Khấu Top 3 Podium");
    expect(reportRes.text).toContain("<svg class=\"bar-chart\"");
    expect(reportRes.text).toContain("@media print");
    expect(reportRes.text).toContain("VETERAN");
    expect(reportRes.text).toContain("SELF_VOTE_FORBIDDEN");

    const previewRes = await agent.get("/api/admin/report.html?preview=1");
    expect(previewRes.status).toBe(200);
    expect(previewRes.headers["content-disposition"]).toMatch(
      /^inline; filename="ai-modern-voting-report-\d{8}-\d{4}\.html"$/
    );
  });

  it("preserves existing votes when Admin syncs updated Google Sheet with new students", async () => {
    const updatedCsv =
      REAL_SHEET_CSV +
      `\n,Nhóm 8,1,NewWave,Trần Minh Tân,SE229999,AI Tutor Mới,,,,`;

    let currentCsv = REAL_SHEET_CSV;
    const config = loadConfig({
      ADMIN_USERNAME: "admin",
      ADMIN_PASSWORD: "super-secret-password",
      SESSION_SECRET: "test-session-secret-32-characters-long!",
      INITIAL_VOTING_OPEN: "true",
    });
    const syncService = new SheetSyncService(
      db,
      "https://example.test/sheet.csv",
      async () => currentCsv
    );
    const { app } = createApp({ config, db, syncService });
    const agent = request.agent(app);
    await agent
      .post("/api/admin/login")
      .send({ username: "admin", password: "super-secret-password" });

    // Cast a vote before Sheet update
    const beforeVote = await request(app).post("/api/votes").send({
      fullName: "Huỳnh Khắc Kiệt",
      mssv: "CE200178",
      targetGroupId: "nhom-2",
      location: FPT_LOCATION,
    });
    expect(beforeVote.status).toBe(201);

    // Sheet adds Nhóm 8 + new student -> Admin clicks Sync Sheet
    currentCsv = updatedCsv;
    const syncRes = await agent.post("/api/admin/sync-sheet");
    expect(syncRes.status).toBe(200);
    expect(syncRes.body.groupCount).toBe(8);

    // Previous vote is preserved AND previous voter still cannot vote a second time
    const dupCheck = await request(app).post("/api/votes").send({
      fullName: "Huỳnh Khắc Kiệt",
      mssv: "CE200178",
      targetGroupId: "nhom-8",
      location: FPT_LOCATION,
    });
    expect(dupCheck.status).toBe(409);

    // Newly synced student can immediately vote
    const newVote = await request(app).post("/api/votes").send({
      fullName: "Trần Minh Tân",
      mssv: "SE229999",
      targetGroupId: "nhom-2",
      location: FPT_LOCATION,
    });
    expect(newVote.status).toBe(201);

    const lb = await request(app).get("/api/leaderboard");
    expect(lb.body.totalVotes).toBe(2);
  });
});
