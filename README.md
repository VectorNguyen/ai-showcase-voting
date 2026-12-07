<div align="center">

# AI Showcase Voting

**Real-time web showcase voting portal & live awards leaderboard built for the AI Thực Chiến Product Showcase Gala**

[![Live Demo](https://img.shields.io/badge/Try_Live_Demo-Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white)](https://ai-modern-voting.vercel.app)
[![Next.js 15](https://img.shields.io/badge/Next.js-15-000000?style=for-the-badge&logo=nextdotjs&logoColor=white)](https://nextjs.org)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev)
[![Express](https://img.shields.io/badge/Express-Node_24-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://expressjs.com)
[![SQLite WAL](https://img.shields.io/badge/SQLite-WAL_+_Vercel_Blob-003B57?style=for-the-badge&logo=sqlite&logoColor=white)](https://nodejs.org/api/sqlite.html)
[![Tailwind CSS v4](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org)

[**Live Demo**](https://ai-modern-voting.vercel.app) · [**Screenshots**](#product-screenshots) · [**4-Layer Anti-Cheating**](#4-layer-anti-cheating-system) · [**Architecture**](#system-architecture) · [**API Reference**](#api-reference) · [**Setup & Deploy**](#local-development--docker)

</div>

---

## Overview

**AI Showcase Voting** is a real-time web product awards voting platform crafted in a **Dark Luxury Glassmorphism** visual style (powered by **Framer Motion** and `canvas-confetti`). The system syncs team rosters and student lists in **read-only mode** from the official Google Sheet CSV, protects ballots with a 4-layer anti-cheating defense across Frontend and Backend, streams live rankings via **Server-Sent Events (SSE)**, and lets organizers export a **self-contained offline HTML final report**.

### Key Features

- **Intuitive Voting Portal (`/`):** Verifies voter identity via `Full Name + Student ID` **and GPS geofencing within FPT University HCMC (Saigon Hi-Tech Park, 500m radius)**, supports instant search across team names, project titles, and members, provides a manual **Refresh List** button alongside 60-second auto-sync, links directly to each team's live demo, and issues a cryptographically formatted vote receipt (`ATC-XXXXXXXX`) with celebratory feedback.
- **Live Gala Leaderboard (`/leaderboard`):** Features a **Top 3 Awards Podium** (Champion, 1st Runner-Up, 2nd Runner-Up), real-time rankings pushed over an **SSE Stream**, and a **Public Vote Transparency Feed** that masks Student IDs (e.g., `SE18****46`) to balance openness with voter privacy.
- **Admin Control Center (`/admin`):** Protected by **`HttpOnly; SameSite=Lax` cookie sessions**; supports opening/closing polls, toggling blind-results mode to build suspense before awards announcements, re-syncing Google Sheets while preserving custom demo URL overrides, inspecting blocked cheating attempts in the Audit Log, and exporting a standalone offline HTML summary report.
- **Two Flexible Deployment Modes:** Run Full-Stack (`FE/` Next.js + `BE/` Express & SQLite WAL on Docker/Render) **or** deploy **100% Standalone on Vercel** (`FE/` Next.js built-in API routes + `@vercel/blob`).

---

## Product Screenshots

<table>
  <tr>
    <td width="50%" align="center" valign="top">
      <b>Voting Portal &amp; Team Showcase (<code>/</code>)</b><br/>
      <img src="e2e/screenshots/01-home-desktop-initial.png" alt="AI Showcase Voting home portal" width="100%" />
    </td>
    <td width="50%" align="center" valign="top">
      <b>Real-Time SSE Leaderboard &amp; Top 3 Podium (<code>/leaderboard</code>)</b><br/>
      <img src="e2e/screenshots/04-leaderboard-desktop.png" alt="Real-time SSE awards leaderboard" width="100%" />
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <b>Admin Control Center, Audit Log &amp; Report Export (<code>/admin</code>)</b><br/>
      <img src="e2e/screenshots/05-admin-desktop.png" alt="Admin Console and Audit Log" width="88%" />
    </td>
  </tr>
</table>

---

## 4-Layer Anti-Cheating System

| Protection Layer | Enforcement Mechanism | Blocked Behavior |
|---|---|---|
| **1. Official Roster Verification** | Vietnamese Unicode normalization + exact `Full Name + Student ID` lookup against the read-only Google Sheet CSV | Impersonation or mismatched name / Student ID (`VOTER_NOT_FOUND`) |
| **2. Self-Vote Prevention** | Validated in UI, service layer, and database constraint `CHECK(voter_group_id <> target_group_id)` | Team members voting for their own team (`SELF_VOTE_FORBIDDEN`) |
| **3. Duplicate & Race-Condition Guard** | `UNIQUE(mssv_normalized)` constraint combined with `BEGIN IMMEDIATE` transactions on SQLite WAL | Voting twice or firing concurrent parallel requests (`ALREADY_VOTED`) |
| **4. Rate Limiting & Audit Trail** | Salted IP-hash (`IP_HASH_SALT`) rate limits on `/verify` and `/votes`, `votingOpen` gate checks, and full Audit Log persistence | Request flooding (`RATE_LIMITED`) or voting after polls close (`VOTING_CLOSED`) |
| **5. Campus GPS Geofencing** | Browser GPS + server-side Haversine distance validation against **FPT University HCMC (Saigon Hi-Tech Park, 500m radius)** | Missing GPS (`LOCATION_REQUIRED`) or voting from outside campus (`OUTSIDE_CAMPUS`) |

---

## System Architecture

```mermaid
flowchart LR
  User["Voters / Organizers\n(Desktop & Mobile)"] --> FE["FE/ — Next.js 15 App Router\nReact 19 · Tailwind v4 · Framer Motion"]

  FE -->|"Full-Stack Mode\n(when BACKEND_URL is set)"| BE["BE/ — Express + Node.js 24\nSQLite WAL · SSE Stream · Rate Limiter"]
  BE --> DB[("voting.db\nSQLite WAL")]
  BE -->|"Read-Only CSV Sync"| SHEET["Google Sheet CSV\n(Official Class Roster)"]

  FE -.->|"Standalone Vercel Mode\n(without BACKEND_URL)"| BLOB[("@vercel/blob\nNext.js API Route")]
  BLOB -.->|"Read-Only CSV Sync"| SHEET
```

---

## API Reference

| Group | Method | Endpoint | Access | Description |
|---|---|---|---|---|
| **System** | `GET` | `/api/health` | Public | Server & database health check |
| **Voting** | `GET` | `/api/groups` | Public | List showcase teams, members, demo links & aggregate stats |
| **Voting** | `POST` | `/api/voter/verify` | Public | Verify `fullName` + `mssv` pair prior to voting |
| **Voting** | `POST` | `/api/votes` | Public (Verified) | Record a valid ballot (blocks duplicates & self-votes) and return receipt code |
| **Realtime** | `GET` | `/api/leaderboard` | Public | Fetch current rankings and masked public vote log |
| **Realtime** | `GET` | `/api/leaderboard/stream` | Public | **Server-Sent Events (SSE)** stream pushing live leaderboard updates |
| **Admin Auth** | `POST` | `/api/admin/login` | Public | Authenticate admin and issue `HttpOnly` session cookie |
| **Admin Auth** | `POST` | `/api/admin/logout` | Public | Sign out and clear admin session cookie |
| **Admin Auth** | `GET` | `/api/admin/session` | Public | Check active admin session status |
| **Admin** | `GET` | `/api/admin/overview` | Admin | Ballot totals, Google Sheet sync warnings & blocked cheating metrics |
| **Admin** | `POST` | `/api/admin/sync-sheet` | Admin | Re-sync read-only Google Sheet CSV while preserving demo URL overrides |
| **Admin** | `PATCH` | `/api/admin/settings` | Admin | Toggle voting portal (`votingOpen`) and blind-results mode (`hideResults`) |
| **Admin** | `PATCH` | `/api/admin/groups/:id` | Admin | Update project title or HTTPS demo URL for a team |
| **Admin** | `GET` | `/api/admin/audit-logs` | Admin | Filter & inspect all valid votes and blocked cheating attempts |
| **Admin** | `GET` | `/api/admin/report.html` | Admin | Export standalone offline HTML summary report |

---

## Local Development & Docker

### 1. Local Development (Node.js 24+)

```bash
git clone https://github.com/VectorNguyen/ai-showcase-voting.git
cd ai-showcase-voting
npm install
cp .env.example .env

# Run BE (port 4000) and FE (port 3000) together
npm run dev

# Or run in two separate terminals:
npm run dev:be   # http://localhost:4000
npm run dev:fe   # http://localhost:3000
```

- **Voting Portal:** `http://localhost:3000`
- **Live Leaderboard:** `http://localhost:3000/leaderboard`
- **Admin Console:** `http://localhost:3000/admin` *(default dev credentials: `admin` / `admin123456`)*
- **Backend Health:** `http://localhost:4000/api/health`

### 2. Docker Compose

```bash
cp .env.example .env
docker compose up --build
```

---

## Production Deployment

### Option A — Full-Stack: Render (`BE/` SQLite WAL) + Vercel (`FE/`) *(Recommended for SSE Realtime)*

1. **Deploy Backend (`BE/`) to Render:**
   - Open [Render](https://render.com) → **New → Blueprint** → select `VectorNguyen/ai-showcase-voting`.
   - Render reads [`render.yaml`](render.yaml) (`BE/Dockerfile`, Singapore region, Persistent Disk `/app/data` for `voting.db`, `/api/health` healthcheck).
   - Set `ADMIN_PASSWORD` (`SESSION_SECRET`, `IP_HASH_SALT`, `GOOGLE_SHEET_CSV_URL`, `COOKIE_SECURE=true` are pre-configured) → click **Apply**.
   - Copy the backend URL (e.g., `https://ai-modern-voting-be.onrender.com`).

2. **Deploy Frontend (`FE/`) to Vercel:**
   - Open [Vercel](https://vercel.com/new) → import `VectorNguyen/ai-showcase-voting`.
   - Set **Root Directory** = `FE` (automatically picks up [`FE/vercel.json`](FE/vercel.json) in Singapore `sin1`).
   - Add environment variable: `BACKEND_URL` = `https://<your-render-service>.onrender.com` *(no trailing `/`)*.
   - Deploy — `/api/*` proxies same-origin to Render so `HttpOnly; Secure; SameSite=Lax` admin cookies work seamlessly.

### Option B — 100% Standalone on Vercel (`FE/` + Vercel Blob)

To deploy as a single Vercel project with no external backend:
1. Import `VectorNguyen/ai-showcase-voting` on Vercel with **Root Directory** = `FE`.
2. Leave `BACKEND_URL` unset — Next.js uses its built-in API route (`FE/src/app/api/[...path]/route.ts`) backed by **Vercel Blob** (`BLOB_READ_WRITE_TOKEN`).
3. Configure `ADMIN_PASSWORD`, `SESSION_SECRET`, `GOOGLE_SHEET_CSV_URL`, attach a Vercel Blob Store, and deploy.

---

## Testing & Verification

```bash
npm run typecheck   # Strict TypeScript across BE/ and FE/
npm test            # Vitest: BE (19 tests: anti-cheating, CSV, normalizer, API) + FE (6 UI tests)
npm run build       # Production build for BE/ and FE/
```

Playwright E2E scripts (`e2e/verify.mjs`, `e2e/verify-reports.mjs`) automatically capture verification screenshots on both **Desktop `1440×900`** and **Mobile `375×812`**, stored in [`e2e/screenshots/`](e2e/screenshots/).

---

## Workspace Structure

```text
ai-showcase-voting/
├── BE/                     # Express + TypeScript + node:sqlite WAL + Read-only Sheet Sync + SSE + HTML Report
│   ├── src/                # app.ts, db.ts, auth.ts, csv-parser.ts, normalizer.ts, rate-limiter.ts, sheet-sync.ts, report.ts
│   ├── tests/              # 19 Vitest suites (anti-cheating, admin-and-api, csv-parser, normalizer)
│   └── Dockerfile
├── FE/                     # Next.js 15 App Router + React 19 + Tailwind CSS v4 + Framer Motion
│   ├── src/app/            # /, /leaderboard, /admin, /api/[...path] (Vercel Blob standalone)
│   ├── src/components/     # Navbar, VoterVerifyBar, TeamCard, VoteConfirmModal, LeaderboardPodium, AdminConsole
│   ├── tests/              # Vitest + Testing Library UI component tests
│   ├── vercel.json
│   └── Dockerfile
├── e2e/                    # Playwright verification scripts & Desktop/Mobile evidence screenshots
├── docs/                   # SRS/PRD, Architecture, Stitch Design System & Offline Final HTML Report
├── docker-compose.yml      # One-command full-stack container orchestration
└── render.yaml             # Render Blueprint for BE/ persistent disk deployment
```

---

## Documentation & Reports

- **Requirements Specification (SRS / PRD):** [docs/product/srs-voting-web.md](docs/product/srs-voting-web.md)
- **System Architecture:** [docs/architecture/voting-web.md](docs/architecture/voting-web.md)
- **Design System (Stitch):** [docs/design/DESIGN_SYSTEM.md](docs/design/DESIGN_SYSTEM.md)
- **Offline Final Summary Report (HTML):** [docs/reports/final-report.html](docs/reports/final-report.html)
- **GitHub Project Board:** [Project #5](https://github.com/users/VectorNguyen/projects/5)
