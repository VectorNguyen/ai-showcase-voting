import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { FPT_CAMPUS_LAT, FPT_CAMPUS_LNG, FPT_CAMPUS_RADIUS_M } from "@/lib/geofence";

export const DEFAULT_SHEET_URL =
  "https://docs.google.com/spreadsheets/d/10jBJAt68jSR1cXLyDQuTV93GTu0tZ_9CfXqbzLTCAVg/export?format=csv&gid=0";

export const ADMIN_COOKIE_NAME = "voting_admin_session";
export const SESSION_TTL_SEC = 8 * 60 * 60; // 8 hours

export function getServerConfig() {
  return {
    googleSheetCsvUrl: process.env.GOOGLE_SHEET_CSV_URL || DEFAULT_SHEET_URL,
    adminUsername: process.env.ADMIN_USERNAME || "admin",
    adminPassword: process.env.ADMIN_PASSWORD || "admin123456",
    sessionSecret:
      process.env.SESSION_SECRET ||
      "ai-thuc-chien-voting-vercel-secret-please-override-32chars",
    cookieSecure:
      process.env.COOKIE_SECURE === "true" || process.env.VERCEL === "1" || process.env.NODE_ENV === "production",
    ipHashSalt: process.env.IP_HASH_SALT || "ai-thuc-chien-2026-ip-salt",
    campusLat: Number(process.env.FPT_CAMPUS_LAT ?? FPT_CAMPUS_LAT),
    campusLng: Number(process.env.FPT_CAMPUS_LNG ?? FPT_CAMPUS_LNG),
    campusRadiusMeters: Number(process.env.FPT_CAMPUS_RADIUS_M ?? FPT_CAMPUS_RADIUS_M),
    requireCampusLocation: process.env.REQUIRE_CAMPUS_LOCATION !== "false",
  };
}

export function cleanText(input: string): string {
  return input.normalize("NFC").trim().replace(/\s+/g, " ");
}

export function normalizeFullName(input: string): string {
  return cleanText(input).toLocaleLowerCase("vi-VN");
}

export function normalizeMssv(input: string): string {
  return input.normalize("NFC").replace(/\s+/g, "").toUpperCase();
}

export function maskMssv(mssv: string): string {
  const norm = normalizeMssv(mssv);
  if (!norm) return "";
  if (norm.length <= 4) return `${norm.slice(0, 1)}***`;
  if (norm.length <= 6) return `${norm.slice(0, 2)}**${norm.slice(-2)}`;
  return `${norm.slice(0, 4)}****${norm.slice(-2)}`;
}

export function slugifyBlock(blockName: string): string {
  const cleaned = cleanText(blockName)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "nhom";
}

export function extractBlockSortOrder(blockName: string, fallback: number): number {
  const match = /\d+/.exec(blockName);
  if (!match) return fallback;
  const parsed = Number.parseInt(match[0], 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function validateDemoUrl(
  rawUrl: string
): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (trimmed === "") return { ok: true, value: "" };
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, error: "Link Web Demo chỉ chấp nhận giao thức http:// hoặc https://" };
    }
    return { ok: true, value: parsed.toString() };
  } catch {
    return { ok: false, error: "Link Web Demo không đúng định dạng URL hợp lệ" };
  }
}

export function hashIp(ip: string, salt: string): string {
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 16);
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    timingSafeEqual(bufA, bufA);
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

export function verifyAdminCredentials(username: string, password: string): boolean {
  const cfg = getServerConfig();
  return safeEqual(username.trim(), cfg.adminUsername) && safeEqual(password, cfg.adminPassword);
}

export function signAdminToken(username: string): string {
  const cfg = getServerConfig();
  const payload = { u: username, exp: Date.now() + SESSION_TTL_SEC * 1000 };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", cfg.sessionSecret).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyAdminToken(
  token: string | undefined
): { authenticated: true; username: string } | { authenticated: false; username: null } {
  if (!token) return { authenticated: false, username: null };
  const parts = token.split(".");
  if (parts.length !== 2) return { authenticated: false, username: null };
  const encoded = parts[0] ?? "";
  const sig = parts[1] ?? "";
  if (!encoded || !sig) return { authenticated: false, username: null };

  const cfg = getServerConfig();
  const expectedSig = createHmac("sha256", cfg.sessionSecret).update(encoded).digest("base64url");
  if (!safeEqual(sig, expectedSig)) return { authenticated: false, username: null };

  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as {
      u?: unknown;
      exp?: unknown;
    };
    if (typeof parsed.u !== "string" || typeof parsed.exp !== "number" || parsed.exp <= Date.now()) {
      return { authenticated: false, username: null };
    }
    return { authenticated: true, username: parsed.u };
  } catch {
    return { authenticated: false, username: null };
  }
}

export interface ParsedMember {
  id: number;
  slotLabel: string;
  fullName: string;
  fullNameNormalized: string;
  mssv: string | null;
  mssvNormalized: string | null;
  isEligibleVoter: boolean;
}

export interface ParsedGroup {
  id: string;
  blockName: string;
  sortOrder: number;
  teamName: string;
  topic: string;
  members: ParsedMember[];
}

export interface SyncWarning {
  rowNumber: number;
  blockName: string;
  teamName: string;
  code: "MISSING_MSSV" | "MISSING_NAME" | "DUPLICATE_MSSV" | "EMPTY_TEAM_NAME";
  message: string;
}

export interface ParsedSheetResult {
  groups: ParsedGroup[];
  totalMembers: number;
  totalEligibleVoters: number;
  warnings: SyncWarning[];
}

function parseRawCsv(csvText: string): string[][] {
  const text = csvText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += 1;
    } else if (ch === "\n" || ch === "\r") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function parseRegistrationSheetCsv(csvText: string): ParsedSheetResult {
  const rows = parseRawCsv(csvText);

  let headerIdx = -1;
  for (let i = 0; i < Math.min(rows.length, 15); i += 1) {
    const r = rows[i];
    if (!r) continue;
    const colB = cleanText(r[1] ?? "").toLocaleLowerCase("vi-VN");
    const colE = cleanText(r[4] ?? "").toLocaleLowerCase("vi-VN");
    if (colB === "khối nhóm" && colE === "họ và tên") {
      headerIdx = i;
      break;
    }
  }

  if (headerIdx === -1) {
    throw new Error("Không tìm thấy dòng tiêu đề chuẩn trong Google Sheet CSV");
  }

  const groupMap = new Map<string, ParsedGroup>();
  const seenMssv = new Set<string>();
  const warnings: SyncWarning[] = [];

  let currentBlock = "";
  let currentTeam = "";
  let currentTopic = "";
  let groupSeq = 0;
  let memberSeq = 0;

  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const r = rows[i];
    if (!r) continue;
    const rowNumber = i + 1;

    const blockCell = cleanText(r[1] ?? "");
    const sttCell = cleanText(r[2] ?? "");
    const teamCell = cleanText(r[3] ?? "");
    const nameCell = cleanText(r[4] ?? "");
    const mssvRawCell = cleanText(r[5] ?? "");
    const topicCell = cleanText(r[6] ?? "");

    if (blockCell !== "" && blockCell !== currentBlock) {
      currentBlock = blockCell;
      currentTeam = "";
      currentTopic = "";
    }
    if (!currentBlock) continue;

    if (teamCell !== "") currentTeam = teamCell;
    if (topicCell !== "") currentTopic = topicCell;
    if (nameCell === "" && mssvRawCell === "") continue;

    const groupId = slugifyBlock(currentBlock);
    let group = groupMap.get(groupId);
    if (!group) {
      groupSeq += 1;
      const resolvedTeamName = currentTeam || currentBlock;
      if (!currentTeam) {
        warnings.push({
          rowNumber,
          blockName: currentBlock,
          teamName: resolvedTeamName,
          code: "EMPTY_TEAM_NAME",
          message: `Dòng ${rowNumber} (${currentBlock}): Chưa điền Tên nhóm, tạm dùng "${currentBlock}".`,
        });
      }
      group = {
        id: groupId,
        blockName: currentBlock,
        sortOrder: extractBlockSortOrder(currentBlock, groupSeq),
        teamName: resolvedTeamName,
        topic: currentTopic,
        members: [],
      };
      groupMap.set(groupId, group);
    } else {
      if (currentTeam && group.teamName === group.blockName) group.teamName = currentTeam;
      if (currentTopic && !group.topic) group.topic = currentTopic;
    }

    memberSeq += 1;
    const mssvNorm = normalizeMssv(mssvRawCell);

    if (nameCell === "" && mssvNorm !== "") {
      warnings.push({
        rowNumber,
        blockName: currentBlock,
        teamName: group.teamName,
        code: "MISSING_NAME",
        message: `Dòng ${rowNumber} (${currentBlock} · ${group.teamName}): Có MSSV "${mssvNorm}" nhưng thiếu Họ và tên — chưa đủ điều kiện bình chọn.`,
      });
      group.members.push({
        id: memberSeq,
        slotLabel: sttCell || String(group.members.length + 1),
        fullName: `Thành viên (${mssvNorm})`,
        fullNameNormalized: "",
        mssv: mssvNorm,
        mssvNormalized: null,
        isEligibleVoter: false,
      });
      continue;
    }

    let isEligibleVoter = false;
    let storedMssv: string | null = null;
    let storedMssvNorm: string | null = null;

    if (mssvNorm === "") {
      warnings.push({
        rowNumber,
        blockName: currentBlock,
        teamName: group.teamName,
        code: "MISSING_MSSV",
        message: `Dòng ${rowNumber} (${currentBlock} · ${group.teamName}): Thành viên "${nameCell}" thiếu MSSV — chưa đủ điều kiện bình chọn.`,
      });
    } else if (seenMssv.has(mssvNorm)) {
      warnings.push({
        rowNumber,
        blockName: currentBlock,
        teamName: group.teamName,
        code: "DUPLICATE_MSSV",
        message: `Dòng ${rowNumber} (${currentBlock} · ${group.teamName}): MSSV "${mssvNorm}" bị trùng lặp trong Sheet.`,
      });
    } else {
      seenMssv.add(mssvNorm);
      isEligibleVoter = true;
      storedMssv = mssvNorm;
      storedMssvNorm = mssvNorm;
    }

    group.members.push({
      id: memberSeq,
      slotLabel: sttCell || String(group.members.length + 1),
      fullName: nameCell,
      fullNameNormalized: normalizeFullName(nameCell),
      mssv: storedMssv,
      mssvNormalized: storedMssvNorm,
      isEligibleVoter,
    });
  }

  const groups = Array.from(groupMap.values()).sort((a, b) => a.sortOrder - b.sortOrder);
  const totalMembers = groups.reduce((acc, g) => acc + g.members.length, 0);
  const totalEligibleVoters = groups.reduce(
    (acc, g) => acc + g.members.filter((m) => m.isEligibleVoter).length,
    0
  );

  return { groups, totalMembers, totalEligibleVoters, warnings };
}

export function buildReportFilename(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);

  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? "00";
  const hh = get("hour") === "24" ? "00" : get("hour");
  return `ai-modern-voting-report-${get("year")}${get("month")}${get("day")}-${hh}${get("minute")}.html`;
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
