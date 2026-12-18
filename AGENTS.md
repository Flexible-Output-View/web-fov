# AGENTS.md — web-fov (FOV web platform)

Instructions for AI agents working in this repository. Human contributors: see
[`contributing.md`](contributing.md) (redirects to the official FOV
documentation) and [`DOCUMENTS/`](DOCUMENTS/). When this file and the docs
disagree, trust the code and the CI workflows, then fix this file.

## What this repo is

The viewer-facing web platform for **Flexible Output View (FOV)**: streamers
broadcast multi-track video/audio over SRT with the companion
[`obs-studio-fov`](https://github.com/Flexible-Output-View/obs-studio-fov)
app, and viewers watch in the browser with a layout and audio mix they
customize themselves.

No hardcoded scale assumptions: this is a **single-server demo-scale**
system (one backend process, max 12 simultaneous streams, no replay, no chat
history — see "Hard limits" below). Architecture rationale:
[`DOCUMENTS/ARCHITECTURE.md`](DOCUMENTS/ARCHITECTURE.md); security details:
[`DOCUMENTS/SECURITY.md`](DOCUMENTS/SECURITY.md).

Licence: **MIT** (`LICENSE`). Everything in `npm` must stay permissive
(MIT/BSD/Apache-2.0) — see `DOCUMENTS/licenses-compatibility.md`.

## Architecture

```
Streamer (obs-studio-fov) ──SRT/UDP 9999-10010──► Backend (Express :4000)
                                                    ├─ /api/*  accounts, streams, settings
                                                    ├─ FFmpeg per stream ─► HLS files (MEDIA_ROOT)
                                                    ├─ Socket.IO  chat + viewer presence
                                                    └─ PostgreSQL 18 (users, follows, settings)
Browser ──► nginx :4200 ──► /api, /socket.io ──► backend · else ──► Angular SPA
```

| Part | Where | Notes |
|---|---|---|
| Backend entry | `backend/src/index.js` | DB check → `ensureSchema()` → wipe old HLS → HTTP + Socket.IO. Middleware order is load-bearing: `cors()` → request logger → security → media router (mounted at root, full `/api/...` paths) → `/api-docs` → `/api` → error handler |
| Media ingest | `backend/src/mediaServer.mjs` | **No MediaMTX, no RTMP, no WebRTC** — one FFmpeg process per stream listens in SRT and writes per-track HLS. Routes `/api/ffmpeg/register`, `/register/debug`, `/stop`, `/status`, static `/api/hls/...` live here, **not** in `src/routes/` |
| DB layer | `backend/src/db.js`, `backend/src/schema.js` | `pg` pool (max 5) rewriting `?` placeholders to `$n`; `ensureSchema()` migrates existing databases idempotently; initial schema is `fovwebdb.sql` |
| Routes | `backend/src/routes/` | One file per resource (auth, users, streams, categories, twitch, chat, health). Trap: the settings router (`/api/streams/me`, stream key) is mounted from `routes/streams.js` **before** `/:id`, not from `routes/index.js` — `/me` must never be parsed as a stream id |
| Chat / presence | `backend/src/chatSocket.js`, `viewerPresence.js` | Socket.IO rooms per stream (max 10/socket), JWT checked server-side, 10 msg/10 s throttle; viewers counted in memory (30 s TTL) |
| Frontend | `fov-angular/src/app/` | Angular **20**, standalone components only (no NgModules), lazy routes via `loadComponent`; `pages/`, `components/` (incl. `fov-player`: one `hls.js` player per track, synced via `EXT-X-PROGRAM-DATE-TIME`), `services/`, `guards/`, `interceptors/`, `models/` — there is no `core/`/`shared/`/`features/` folder |
| Demo stream | `demo-publisher/` | Container that registers a demo user and loops two Blender movies (CC BY) into the backend over SRT |
| Deploy | `docker-compose.yml` (+`.dev`/`.prod`/`.test` overrides), `nginx.conf.template` | 5 services: backend, frontend, `fov-db`, demo, nginx (`:4200`). Prod uses the external `nginx-proxy-network` and terminates TLS in an external reverse proxy |

## Run it (there are no root npm scripts)

Node **22** (`.nvmrc` = 22.23.3; `engines` ≥22.12 <23, npm ≥10 <11,
`engine-strict=true` — `npm ci` refuses other versions), PostgreSQL 18, and
FFmpeg **with SRT support** (`ffmpeg -protocols | grep -w srt` must print
`srt`; macOS: `brew install ffmpeg-full` + `FFMPEG_PATH`).

Docker (primary path) — `.env` at the root is **required even with Docker**
(git-ignored; without `DB_PASSWORD` Postgres refuses to start):

```bash
cp .env.example .env   # set DB_PASSWORD, JWT_SECRET, DEMO_USER_PASSWORD, SRT_URL
docker compose up --build   # http://localhost:4200
```

Without Docker (full guide: `DOCUMENTS/DEVELOPMENT.md`):

```bash
# 1. Database only (fovwebdb.sql creates the tables — destructive, see below)
docker run -d --name fov-dev-db -p 127.0.0.1:5432:5432 \
  -e POSTGRES_USER=root -e POSTGRES_PASSWORD=examplepassword -e POSTGRES_DB=fovwebdb \
  -v "$PWD/fovwebdb.sql:/docker-entrypoint-initdb.d/init.sql:ro" postgres:18-bookworm

# 2. Backend → http://localhost:4000
cd backend && npm ci && cp .env.example .env && node test-db.js && npm run dev

# 3. Frontend → http://localhost:4200 (second terminal)
cd fov-angular && npm ci
# create src/environments/environment.ts from environment.example.ts,
# replacing API_URL_HERE with http://localhost:4000/api — without it the build fails
npm start
```

Docs use bash — on Windows, translate (`sed`, `$PWD`, `grep -w srt`, …) to
PowerShell equivalents instead of copy-pasting blindly.

### Verification commands (run from each subfolder)

```bash
# backend/
npm run lint            # ESLint 8 (4-space indent, single quotes, semicolons, ===)
npm run lint:fix
npm test                # Jest unit tests (DB mocked with jest.unstable_mockModule)
npm run test:coverage   # + coverage — 80% global threshold is enforced here
npm run test:integration  # real PostgreSQL via docker-compose.test.yml (not CI)

# fov-angular/
npm run format:check    # Prettier — CI checks this BEFORE the tests (no ESLint here)
npm run format          # apply Prettier
npm test -- --watch=false --browsers=ChromeHeadless --code-coverage
npm run test:a11y       # axe audit (WCAG 2.2 AA), required for any UI change
npm run build
```

Coverage reality: the **80% thresholds enforced by Jest/Karma are the real
gate** (`backend/jest.config.js`, `fov-angular/karma.conf.js`). Codecov shows
`target: 80%` but `threshold: 0%` (`codecov.yml`) — do not lower the Jest/Karma
thresholds to make a change pass; add tests instead. Frontend tests need
Chrome headless; if Karma cannot launch a browser locally, say so rather than
claiming tests passed.

## Backend rules (non-negotiable)

- **Schema changes touch two files**: `fovwebdb.sql` (fresh installs) **and**
  `backend/src/schema.js` (`ensureSchema()`, idempotent `IF NOT EXISTS` for
  existing DBs). `fovwebdb.sql` starts with `DROP TABLE` — never replay it on
  a database you want to keep, and remember Docker only runs it when the
  volume is first created (`down -v` = destroyed local DB).
- **SQL is parameterized everywhere**: `db.query('… WHERE id = ?', [id])`.
  Never concatenate a value into a query string. (One static-whitelist
  exception exists in `schema.js` `removeInvalidImages()` — do not imitate it
  with user input.)
- **Validate every input** before use (`src/utils/validation.js`,
  `utils/auth.js`): types, lengths, formats, NUL bytes, DB-int32 bounds, and
  the reserved-username list (names colliding with frontend routes:
  `login`, `register`, `profile`, `discover`, `stream`, `api`, …). Invalid
  values get a 4xx, never a 500. Images: base64 data URLs PNG/JPEG/GIF/WebP
  only, magic bytes checked, ≤3 MB; no SVG, no external URLs.
- **New route recipe**: file in `src/routes/`, register in
  `src/routes/index.js` (respect the `/me`-before-`/:id` trap above), document
  in `src/swagger.js` (served at `/api-docs`), add tests mirroring the
  `jest.unstable_mockModule` pattern in `src/__tests__/`.
- **Logging**: structured one-line logs via `createLogger('component')`
  (`src/logger.js`) only — no ad-hoc `console.log` (ESLint warns above
  `warn`/`error`/`log`, but the convention is the logger). **Never log**
  passwords, JWTs, stream keys, or request bodies; `errorHandler.js` is built
  log-safe on purpose (generic 500 message, details server-side only). A past
  incident fixed exactly this (Dec 2026) — do not regress it.
- **Secrets**: `JWT_SECRET` is required outside tests (no fallback);
  `TWITCH_SECRET` is backend-only (frontend calls only
  `GET /api/twitch/top-categories`) — never expose it client-side despite the
  stale TODO in `.env.example`. Secrets live in git-ignored `.env` files /
  GitHub environments; if one leaks, rotate first, then clean the code.
  Changing `JWT_SECRET` logs everyone out.
- **DB outage behaviour**: Postgres down ⇒ DB routes answer
  `503 Database unavailable`, live HLS keeps playing, pool reconnects. But at
  **startup** the DB must answer `SELECT 1` or the process exits. Preserve
  this split.
- Known accepted gaps — do not silently "fix" or claim fixed: CORS is open
  (`cors()` accepts any origin; `CORS_ORIGIN` is **not read by the code** —
  acceptable today only because auth is a Bearer header, not a cookie), rate
  limits are in-memory (reset on restart), TLS is terminated by the external
  reverse proxy (the app serves HTTP + HSTS).

## Media contract (shared with obs-studio-fov)

- Encoder flow: `POST /api/ffmpeg/register` with the stream key
  (`fov_` + 43 base64url chars) → backend picks a free port in
  **9999–10010** (12 streams max, then 503) → spawns FFmpeg SRT listener →
  responds `{"srtUrl": …}` **only once the port is actually bound**
  (`waitForSrtListener`; this wait exists to kill a Docker/macOS race — do
  not remove it). Track config: 1..`MAX_TRACKS` (default 16) video/audio
  tracks, names ≤100 chars. `POST /api/ffmpeg/stop` requires the **same
  valid stream key**.
- FFmpeg uses codec **copy** (no re-encode), HLS segments of 2 s with
  `program_date_time` (the frontend syncs tracks on it). The
  `/register/debug` endpoint (hardcoded VLC `srt://0.0.0.0:5555`, no FFmpeg
  spawn) is a debug surface — keep it behind the same stream-key check.
- **Version pairing with `obs-studio-fov` is by branch/tag**: web `dev` ↔
  obs `dev`, web `main` ↔ obs `master`, release `vX.Y` ↔ tag `vX.Y`. Any
  change to `/ffmpeg/*` payloads, fields, or status codes must be mirrored in
  `obs-studio-fov` and validated by `fov-integration-test.yml` (which always
  tests against obs `dev`).

## Frontend rules

- Angular **20** pinned in `package.json`. Dependabot bumps to 22 and the
  global `@angular/cli@22.2.1` in `fov-angular/Dockerfile` exist but are
  **not merged** — do not assume Angular 22 APIs and do not "fix" the
  Dockerfile CLI version without running `build-images` + tests.
- `src/environments/environment.ts` is **generated and git-ignored** — never
  commit it; produce it from `environment.example.ts`. All services use
  `environment.apiUrl`. Auth token lives in `localStorage` and is injected by
  `auth.interceptor.ts`, which makes the nginx CSP (`nginx.conf.template`)
  the main anti-XSS defense — do not loosen it without a security review.
- Accessibility is a requirement, not a polish item (RGAA / WCAG 2.1 AA
  claimed, **2.2 AA audited in CI**, `lang="fr"`): full keyboard navigation,
  visible focus, `aria-live`/`role="alert"`, contrast ≥4.5:1, never
  color-only. Run `npm run test:a11y` for any UI change and keep the specs in
  `src/app/accessibility/` green.
- Only `dashboard/stream` is guarded (`authGuard` in `app.routes.ts`);
  `:username` is a catch-all public-profile route — new top-level paths must
  be added to the backend reserved-username list or they will collide.
- Prettier: single quotes, width 120, 2 spaces, Angular parser for HTML
  (`fov-angular/.prettierrc.json`). There is no frontend ESLint — the PR
  template's generic "eslint/prettier for frontend/backend" line is wrong
  for the frontend.

## Hard limits (by design — don't "fix" without an architecture decision)

- **Single process, single machine**: FFmpeg children, HLS files, chat rooms,
  viewer presence, and rate-limit counters all live in one backend. Two
  backends behind a load balancer do not work (issue #112).
- **Restart kills every live stream** (HLS wiped at boot; no resume), and
  `npm run dev` (nodemon on `src/`) restarts on every save. Videos are
  deleted at stream end — there is **no replay/VOD**.
- **Chat is never persisted** (no history; late joiners and restarts start
  empty). Presence is in-memory with a 30 s TTL. Adding persistence is a
  product/privacy decision (GDPR), not a routine feature.
- Stream visibility: `unlisted` = hidden from `/available` but reachable by
  direct link; `private` = owner only. Do not unify these filters by reflex.

## Git workflow

- PRs target **`dev`** from a dedicated feature/bugfix branch; direct merges
  to `main` are prohibited (branch ruleset via
  `scripts/apply-main-ruleset.sh`, admin-applied; `dev` is deliberately not
  protected). Push to `dev` deploys the dev site, push to `main` deploys
  fovapp.live (both self-hosted runners).
- Commit subjects: `PREFIX: Short description` at the **start** of the
  subject — `ADD`, `FIX`, `RM`, `DOCS`, `REFACT`, `TEST`, `UPDATE`, `MERGE`,
  `FEAT`. CI lint (`.github/scripts/FOV/commit_lint.sh`) uses an unanchored
  regex over the last 10 commits, so `MERGE :` slips through — aim for the
  documented form, not the lint's loophole. Link issues (`Fixes #123`).
- Before pushing: backend `lint` + `test` (+ coverage), frontend
  `format:check` + tests, a11y audit for UI changes. Keep `package-lock.json`
  files committed and install with `npm ci` (reproducible, `engine-strict`).
- Dependencies: Dependabot targets the `bump-dependencies` branch monthly.
  New npm deps must be permissive-licensed (keep the Angular-generated
  `3rdpartylicenses.txt` shipping in the frontend image); FFmpeg in the
  images is Debian GPL — a separate program, do not fold it into the MIT
  codebase. Demo media (Big Buck Bunny, Caminandes) is CC BY — keep the
  Blender credits in the demo stream description.

## Generated files & traps

- Never commit: `.env` (root or `backend/`), `fov-angular/src/environments/environment.ts`,
  `node_modules/`, `dist/`, `coverage/`, `.angular/`, `backend/media/`,
  `sbom/`, logs. The root `.gitignore` is a big generic template — check the
  per-folder `.gitignore` files before trusting an exclusion.
- `docker compose down -v` deletes the local database volume (needed after
  changing `DB_PASSWORD` post-init, but destructive — warn before running).
- `deploy-local.sh` is historical (not used by CI; it `chmod -R 777`s the
  media dir) — don't present it as the standard path.
- `demo-publisher/publish.sh` contains a default demo password if
  `DEMO_USER_PASSWORD` is unset: fine locally, never in production.
- Doc/code mismatches to be aware of (code wins): CI pins Node 22.12.0 while
  `.nvmrc`/Docker use 22.23.3; `.env.example`'s Twitch TODO is stale (secret
  already backend-only); `DB_USER` code fallback is `admin` but `.env`/Compose
  impose `root`; some `DOCUMENTS/` dates are inaccurate.
- Branches `integration-mediaMTX`, `poc-media-over-quic`, `proto` and
  unmerged Dependabot Angular-22 branches are experiments, not the current
  state of `dev`.

## CI at a glance

| Workflow | What it proves |
|---|---|
| `backend-tests.yml` | Postgres 18 service, unit tests + **coverage (80% gate)**, real-PostgreSQL integration tests, ESLint last |
| `angular-tests.yml` | Prettier check, Karma tests + coverage (80% gate) headless Chrome |
| `fov-integration-test.yml` | Full E2E with real `obs-studio-fov@dev` against this stack (90 min) |
| `fov-frontend-accessibility-audit.yml` | axe WCAG audit (light/dark, desktop/mobile) on PRs |
| `fov-frontend-accessibility.yml` | GitHub accessibility scanner on `main` (opens issues) |
| `build-images.yml` | GHCR images for backend/frontend on `main`/`dev`/tags |
| `dependency-track.yml` | CycloneDX SBOM generation/upload (skips silently without secrets) |
| `fov-commits.yml` | Commit-prefix lint (last 10 commits) |
| `fov-deploy.yml` / `fov-deploy-public.yml` | Self-hosted deploys of `dev` / `main` (write `.env` from GitHub env secrets) |

Official documentation (install, contribute, security):
<https://flexible-output-view.github.io/documentation-fov>
· Architecture: [`DOCUMENTS/ARCHITECTURE.md`](DOCUMENTS/ARCHITECTURE.md)
· Development guide: [`DOCUMENTS/DEVELOPMENT.md`](DOCUMENTS/DEVELOPMENT.md)
