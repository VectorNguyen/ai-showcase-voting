<div align="center">

# 🏆 AI Showcase Voting

### One fair vote per student, results live on the big screen.

**A real-time voting site for a class product showcase: students verify themselves against the official class roster, cast one ballot for another team's project, and watch the live leaderboard; organizers open and close voting, hide results for suspense, and export a final report.**

[![Live Demo](https://img.shields.io/badge/Live_Demo-Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white)](https://ai-modern-voting.vercel.app)
[![Next.js](https://img.shields.io/badge/Next.js-15-000000?style=for-the-badge&logo=nextdotjs&logoColor=white)](https://nextjs.org)
[![Express](https://img.shields.io/badge/Express-Node_24-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://expressjs.com)
[![SQLite](https://img.shields.io/badge/SQLite-WAL-003B57?style=for-the-badge&logo=sqlite&logoColor=white)](https://nodejs.org/api/sqlite.html)

[**Try it**](https://ai-modern-voting.vercel.app) · [Features](#-what-it-does) · [How it was built](#-how-it-was-built) · [How it works](#-how-it-works) · [Run it locally](#-getting-started)

[SRS / PRD](docs/product/srs-voting-web.md) · [Architecture](docs/architecture/voting-web.md) · [Design system](docs/design/DESIGN_SYSTEM.md) · [Final report](docs/reports/final-report.html)

</div>

---

## 💡 The problem

At the *AI Thực Chiến* product showcase, student teams present their web apps and the class votes for the best one. A Google Form or a generic poll does not work well here:

- **Easy to cheat.** People can vote several times with other browsers or emails, use a name that is not in the class, or vote for their own team.
- **Messy source data.** The class registration sheet has merged cells, extra spaces in names and student IDs, side tables, and changes right before the event.
- **No control over the reveal.** Organizers cannot collect votes live while hiding the score until voting closes, or close voting instantly.
- **No single place to look.** Nobody has one page to see every team, open their demos and follow the ranking.

---

## 🎮 Try it in a minute

1. Open the [**Live Demo**](https://ai-modern-voting.vercel.app): browse teams, search by team, project or member, and open a team's demo.
2. Open [**/leaderboard**](https://ai-modern-voting.vercel.app/leaderboard) to see the podium and the live, masked vote feed.
3. Voting itself needs a name and student ID from the class roster and a location on campus, so it is meant for the event.

---

## ✨ What it does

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

### 1. Vote once, fairly
- Sign in with **full name + student ID**, checked against the official roster (Vietnamese accents and spaces normalised).
- One ballot per student, never for your own team, only on campus, and you get a receipt code (`ATC-XXXXXXXX`).

### 2. A live leaderboard for the hall screen
- A Top 3 podium and rankings pushed instantly over Server-Sent Events.
- A public vote feed with masked student IDs (`SE18****46`), transparent without exposing anyone.

### 3. An admin console for the organizers
- Open or close voting, hide results until the reveal, re-sync the roster from Google Sheets while keeping edited demo links.
- An audit log of every vote and every blocked attempt, and a one-file offline HTML report of the results.

### 4. Five layers against cheating

| Protection Layer | Enforcement Mechanism | Blocked Behavior |
|---|---|---|
| **1. Official Roster Verification** | Vietnamese Unicode normalization + exact `Full Name + Student ID` lookup against the read-only Google Sheet CSV | Impersonation or mismatched name / Student ID (`VOTER_NOT_FOUND`) |
| **2. Self-Vote Prevention** | Validated in UI, service layer, and database constraint `CHECK(voter_group_id <> target_group_id)` | Team members voting for their own team (`SELF_VOTE_FORBIDDEN`) |
| **3. Duplicate & Race-Condition Guard** | `UNIQUE(mssv_normalized)` constraint combined with `BEGIN IMMEDIATE` transactions on SQLite WAL | Voting twice or firing concurrent parallel requests (`ALREADY_VOTED`) |
| **4. Rate Limiting & Audit Trail** | Salted IP-hash (`IP_HASH_SALT`) rate limits on `/verify` and `/votes`, `votingOpen` gate checks, and full Audit Log persistence | Request flooding (`RATE_LIMITED`) or voting after polls close (`VOTING_CLOSED`) |
| **5. Campus GPS Geofencing** | Browser GPS + server-side Haversine distance validation against **FPT University HCMC (Saigon Hi-Tech Park, 500m radius)** | Missing GPS (`LOCATION_REQUIRED`) or voting from outside campus (`OUTSIDE_CAMPUS`) |

---

## 🛠️ How it was built

Built spec-first with AI: requirements and rules first, then design, then code, with tests and screenshots as evidence.

| Step | What happened | Output |
|---|---|---|
| **1. Requirements** | Analysed the real class sheet (40 rows, merged cells, stray spaces), wrote the problems, users and rules, and the parsing rules for the roster. | [SRS / PRD](docs/product/srs-voting-web.md) |
| **2. Design** | Designed the voting page, leaderboard and admin console for desktop and a 375 px phone in Google Stitch, and recorded the design system. | [`docs/design/`](docs/design/) |
| **3. Architecture** | Chose two deployment modes (Express + SQLite on Render, or all-in-one on Vercel with Blob storage) and designed the anti-cheating layers down to database constraints. | [Architecture](docs/architecture/voting-web.md) |
| **4. Backlog** | Split the work into issues on a GitHub Project board. | [Project #5](https://github.com/users/VectorNguyen/projects/5) |
| **5. Build and test** | Back-end tests for every anti-cheating rule, the CSV parser and the API; front-end component tests; Playwright screenshots at desktop and phone size. | [`e2e/screenshots/`](e2e/screenshots/) |
| **6. Ship** | Deployed and produced an offline final report for the organizers. | Live site, [final report](docs/reports/final-report.html) |

> I later turned this way of working into a reusable template for building apps with AI: [spec-first-template](https://github.com/VectorNguyen/spec-first-template).

---

## 🧠 How it works

```mermaid
flowchart LR
  User["Voters / Organizers\n(Desktop & Mobile)"] --> FE["FE/ — Next.js 15 App Router\nReact 19 · Tailwind v4 · Framer Motion"]

  FE -->|"Full-Stack Mode\n(when BACKEND_URL is set)"| BE["BE/ — Express + Node.js 24\nSQLite WAL · SSE Stream · Rate Limiter"]
  BE --> DB[("voting.db\nSQLite WAL")]
  BE -->|"Read-Only CSV Sync"| SHEET["Google Sheet CSV\n(Official Class Roster)"]

  FE -.->|"Standalone Vercel Mode\n(without BACKEND_URL)"| BLOB[("@vercel/blob\nNext.js API Route")]
  BLOB -.->|"Read-Only CSV Sync"| SHEET
```

- **The roster stays read-only.** Teams and students come from the class Google Sheet CSV; the app never writes to it.
- **Cheating is blocked in the database, not only in the UI.** `UNIQUE` on the normalised student ID, a `CHECK` against self-votes, and `BEGIN IMMEDIATE` transactions stop duplicates even under parallel requests.
- **Admin sessions** use `HttpOnly; SameSite=Lax` cookies; IPs are stored only as salted hashes.

<details>
<summary><b>API reference</b></summary>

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

</details>

---

## 🧰 Tech stack

| Area | Tools |
|---|---|
| Front end | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS 4, Framer Motion, canvas-confetti |
| Back end | Express on Node.js 24, `node:sqlite` in WAL mode, Server-Sent Events |
| Standalone mode | Next.js API routes with Vercel Blob |
| Delivery | Docker Compose, Render (back end with a persistent disk), Vercel |
| Quality | Vitest, Testing Library, Playwright |

---

## ✅ Testing

| Kind | What it covers |
|---|---|
| **Back end** (Vitest, 19) | Each anti-cheating rule, the CSV parser, name and ID normalisation, admin and public API |
| **Front end** (Vitest + Testing Library, 6) | Key UI components |
| **Screenshots** (Playwright) | Every page at desktop `1440×900` and phone `375×812` |

```bash
npm run typecheck
npm test
npm run build
```

---

## 🚀 Getting started

**Prerequisites:** Node.js 24+.

```bash
git clone https://github.com/VectorNguyen/ai-showcase-voting.git
cd ai-showcase-voting
npm install
cp .env.example .env
npm run dev        # back end on :4000, front end on :3000
```

- Voting page: `http://localhost:3000` · Leaderboard: `/leaderboard` · Admin: `/admin` (dev login `admin` / `admin123456`)
- Or run everything in containers: `docker compose up --build`

<details>
<summary><b>Production deployment</b></summary>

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

</details>

<details>
<summary><b>Project structure</b></summary>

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

</details>

---

## 🧭 Known limits & next steps

- **Built for one event.** The campus geofence (FPT University HCMC, 500 m) and the roster format are specific to this showcase; reusing it needs new settings.
- **Live updates depend on the mode.** Server-Sent Events work best in the full-stack mode on Render; the all-Vercel mode suits smaller events.
- **Location can be refused.** Students who deny GPS cannot vote; organizers need a fallback plan at the venue.

---

## 👤 Author

**Vector Nguyen** · [@VectorNguyen](https://github.com/VectorNguyen). Built for the *AI Thực Chiến* product showcase.
