# FOV - Flexible Output View

A flexible, customizable video streaming platform that allows streamers to broadcast multi-track video/audio streams and viewers to personalize their viewing experience.

## CI Status
| Component / Pipeline | Main (Production) | Dev (Development) |
| ---: | :--- | :--- |
| **Deployment** | [![Deploy Public](https://github.com/Flexible-Output-View/web-fov/actions/workflows/fov-deploy-public.yml/badge.svg)](https://github.com/Flexible-Output-View/web-fov/actions/workflows/fov-deploy-public.yml) | [![Deploy Dev](https://github.com/Flexible-Output-View/web-fov/actions/workflows/fov-deploy.yml/badge.svg?branch=dev)](https://github.com/Flexible-Output-View/web-fov/actions/workflows/fov-deploy.yml) |
| **Backend Tests & Lint** | [![Backend Tests](https://github.com/Flexible-Output-View/web-fov/actions/workflows/backend-tests.yml/badge.svg)](https://github.com/Flexible-Output-View/web-fov/actions/workflows/backend-tests.yml) | [![Backend Tests](https://github.com/Flexible-Output-View/web-fov/actions/workflows/backend-tests.yml/badge.svg?branch=dev)](https://github.com/Flexible-Output-View/web-fov/actions/workflows/backend-tests.yml) |
| **Angular Tests** | [![Angular Tests](https://github.com/Flexible-Output-View/web-fov/actions/workflows/angular-tests.yml/badge.svg)](https://github.com/Flexible-Output-View/web-fov/actions/workflows/angular-tests.yml) | [![Angular Tests](https://github.com/Flexible-Output-View/web-fov/actions/workflows/angular-tests.yml/badge.svg?branch=dev)](https://github.com/Flexible-Output-View/web-fov/actions/workflows/angular-tests.yml) |
| **Backend Coverage** | [![Backend Coverage](https://img.shields.io/codecov/c/github/Flexible-Output-View/web-fov/main?flag=backend&label=Backend%20Coverage)](https://codecov.io/gh/Flexible-Output-View/web-fov/branch/main) | [![Backend Coverage](https://img.shields.io/codecov/c/github/Flexible-Output-View/web-fov/dev?flag=backend&label=Backend%20Coverage)](https://codecov.io/gh/Flexible-Output-View/web-fov/branch/dev) |
| **Frontend Coverage** | [![Frontend Coverage](https://img.shields.io/codecov/c/github/Flexible-Output-View/web-fov/main?flag=frontend&label=Frontend%20Coverage)](https://codecov.io/gh/Flexible-Output-View/web-fov/branch/main) | [![Frontend Coverage](https://img.shields.io/codecov/c/github/Flexible-Output-View/web-fov/dev?flag=frontend&label=Frontend%20Coverage)](https://codecov.io/gh/Flexible-Output-View/web-fov/branch/dev) |

Dependency and vulnerability tracking: see
[DOCUMENTS/DEPENDENCY-TRACK.md](DOCUMENTS/DEPENDENCY-TRACK.md).


## 📋 Project Overview

FOV is a complete video streaming solution composed of two main components:

1. **Backend** (`/backend`) - Node.js/Express REST API with SRT ingest and HLS streaming
2. **Frontend** (`/fov-angular`) - Angular-based web client for streaming and viewing

### Key Features

- ✅ Multi-track video/audio streaming support
- ✅ Low-latency SRT (Secure Reliable Transport) ingest protocol
- ✅ HLS (HTTP Live Streaming) delivery to browsers
- ✅ Viewer customization of stream layout and audio mixing
- ✅ Category-based content organization
- ✅ User authentication and profiles
- ✅ Real-time stream status monitoring

---

## 🏗️ Architecture Overview

```
┌─────────────────┐     ┌──────────────────────┐
│  OBS Encoder    │     │  Browser/Client      │
│  (Streamer)     │     │  (Viewer)            │
└────────┬────────┘     └──────────┬───────────┘
         │ SRT (Port 9999)          │ HTTPS
         │                          │
    ┌────▼──────────────────────────▼────┐
    │    FOV Backend (Node.js/Express)    │
    │    Port 4000                        │
    ├─────────────────────────────────────┤
    │ • REST API (/api/users, /streams)   │
    │ • SRT Server (ingest)               │
    │ • FFmpeg Transcoding                │
    │ • HLS Stream Distribution           │
    └────┬──────────────────┬─────────────┘
         │                  │
     ┌────▼─────┐      ┌─────▼──────────┐
     │ Postgres │      │ HLS Media Files│
     │ fovwebdb │      │ /media/hls/    │
     └──────────┘      └────────────────┘
```

---

## 📁 Project Structure

```
web-fov/
├── backend/                    # Node.js REST API & Media Server
│   ├── src/
│   │   ├── index.js           # Express app entry point
│   │   ├── db.js              # Postgres connection pool (pg)
│   │   ├── mediaServer.mjs    # SRT server & HLS transcoding
│   │   └── routes/            # API endpoints
│   │       ├── users.js       # User management
│   │       ├── streams.js     # Stream metadata & HLS
│   │       └── categories.js  # Category management
│   ├── __tests__/             # Unit tests
│   ├── docker-compose.yml     # Local development setup
│   ├── Dockerfile             # Production container
│   └── package.json           # Dependencies
│
├── fov-angular/               # Angular Frontend
│   ├── src/
│   │   ├── app/
│   │   │   ├── components/    # Reusable UI components
│   │   │   ├── services/      # API clients
│   │   │   ├── pages/         # Route pages
│   │   │   └── models/        # TypeScript interfaces
│   │   ├── assets/            # Images, media
│   │   └── environments/      # Config by environment
│   ├── angular.json           # Angular CLI config
│   └── package.json           # Dependencies
│
├── docker-compose.yml         # Full stack (backend + frontend + DB)
├── docker-compose.prod.yml    # Production deployment
└── readme.md                  # This file
```

---

## 📌 Versions (figées)

> Les versions JS sont figées via `backend/package-lock.json` et `fov-angular/package-lock.json` (versionnés). Installer avec `npm ci`, jamais `npm i` en CI/Docker.

| Software | Version exigée / figée | Source de vérité |
|----------|------------------------|------------------|
| **Node.js** | `22.23.3` (`.nvmrc`, Dockerfiles); `22.12.0` in CI workflows | `.nvmrc`, `engines`, `Dockerfile`, CI |
| **npm** | `>=10 <11` (`engine-strict=true`) | `engines`, `.npmrc` |
| **Angular** | `20.3.18` | `fov-angular/package-lock.json` (`^20.3.16` dans `package.json`) |
| **Angular CLI** | `20.3.24` | `fov-angular/package-lock.json` + `fov-angular/Dockerfile` (`npm install -g @angular/cli@20.3.24`) |
| **TypeScript** | `5.9.3` | `fov-angular/package-lock.json` (`~5.9.3`) |
| **RxJS** | `7.8.2` | `fov-angular/package-lock.json` (`~7.8.0`) |
| **hls.js** | `1.6.15` | `fov-angular/package-lock.json` (`^1.6.15`) |
| **zone.js** | `0.15.1` | `fov-angular/package-lock.json` (`~0.15.0`) |
| **Express** | `4.22.1` | `backend/package-lock.json` (`^4.22.1`) |
| **pg (Postgres driver)** | `8.23.0` | `backend/package-lock.json` (`^8.23.0`) |
| **jsonwebtoken** | `9.0.3` | `backend/package-lock.json` (`^9.0.3`) |
| **bcryptjs** | `3.0.3` | `backend/package-lock.json` (`^3.0.3`) |
| **Jest / Supertest (dev)** | `29.7.0` / `6.3.4` | `backend/package-lock.json` |
| **Image Node (Docker)** | `node:22.23.3-bookworm-slim` | `backend/Dockerfile`, `fov-angular/Dockerfile` |
| **Postgres (Docker)** | `postgres:18-bookworm` | `docker-compose.yml` |
| **Nginx (prod frontend)** | `nginx:1.31.10-alpine` | `docker-compose.yml` |
| **FFmpeg** | via `apt` sur base `bookworm` (non pinné côté apt) | `backend/Dockerfile` — `which ffmpeg` pour vérifier |

---

## 🚀 Quick Start

### Prerequisites

- **Docker** & **Docker Compose** (recommended)
- OR manually: Node.js `22.23.3` (voir `.nvmrc`), npm `10.x`, Postgres `18`

### Use the same version of FOV Software and web-fov

[FOV Software](https://github.com/Flexible-Output-View/obs-studio-fov) (the OBS-based application used to stream) and this web platform must be in the **same version**. Otherwise they may not work correctly together.

| FOV Software (`obs-studio-fov`) | Web platform (`web-fov`) |
|---------------------------------|--------------------------|
| Release `v1.3` | Tag `v1.3` |
| Branch `master` | Branch `main` |
| Branch `dev` | Branch `dev` |

The download buttons on the site ("Comment ça marche" page) always give the **latest release** of FOV Software, while `git clone` gives you the `main` branch of `web-fov`. If you use a released FOV Software, switch `web-fov` to the tag with the same number, as shown below.

### Option 1: Docker Compose (Recommended)

```bash
# Clone repository
git clone <repo> && cd web-fov

# Only if you use a released FOV Software: switch to the same version
git checkout v1.3

# Create the .env file at the root of the repository (required)
cp .env.example .env
# Edit .env and replace the placeholder values (see below)

# Start all services (backend, frontend, Postgres, demo stream, nginx)
docker-compose up --build

# Services will be available at:
# - Frontend: http://localhost:4200
# - Backend API: http://localhost:4200/api
# - Postgres: localhost:5432
```

**The `.env` file is required with Docker too.** It is ignored by git, so a fresh clone never contains it. Without it, the database has no password and refuses to start, and every other service waits for it and fails.

| Variable | What to set |
|----------|-------------|
| `DB_PASSWORD` | Any password, for the Postgres container |
| `JWT_SECRET` | A long random string, used to sign login tokens |
| `DEMO_USER_PASSWORD` | Any password of at least 8 characters, for the demo stream account |
| `TWITCH_ID` / `TWITCH_SECRET` | Your Twitch application credentials. Without them the stack starts, but the Twitch categories are not loaded |

The other variables can keep their default value for a local install. If you switched to a tag, variables and ports can differ a little: the `.env.example` and `docker-compose.yml` of that tag are the reference.

> Postgres saves `DB_PASSWORD` the first time it starts. To change it later, run `docker compose down -v` before starting again. This **deletes the local database**.

### Option 2: Manual Setup

**Backend:**
```bash
cd backend
npm ci
cp .env.example .env
# Edit .env with your database credentials
npm run dev  # Runs on http://localhost:4000
```

**Frontend:**
```bash
cd fov-angular
npm ci
npm start  # Runs on http://localhost:4200
```

---

## 📡 Media Pipeline

### How Streaming Works

```
1. Streamer (OBS):
   - Configures video sources (camera, screen share, etc.)
   - Sends via SRT protocol to backend (port 9999)

2. Backend (mediaServer.mjs):
   - Listens for SRT ingest
   - Transcodes with FFmpeg
   - Generates HLS segments
   - Serves .m3u8 playlists & .ts segments

3. Viewer (Browser):
   - Requests HLS playlist from API
   - Streams video segments
   - Customizes layout/audio via web client
```

### SRT Configuration

Encoders must first register with the stream key shown on the stream
configuration page (`POST api/ffmpeg/register`, with the key in `streamId`). The
register request is refused with `401 { "error": "Invalid stream key" }` when
the key is missing, malformed, unknown, or revoked, and only then is an SRT
listener created for that stream.

Encoders should use these settings:

| Setting | Value |
|---------|-------|
| **Protocol** | SRT |
| **Host** | backend server IP/domain |
| **Port** | returned by `POST api/ffmpeg/register` (starts at 9999) |
| **Mode** | Caller |
| **Bitrate** | 5000-10000 kbps (adjust for quality) |
| **FPS** | 30 or 60 |
| **Resolution** | 1920x1080 or 1280x720 |

The returned URL includes `connect_timeout=15000`. On Docker Desktop the first
host-to-container UDP flow can take several seconds to establish; the longer
timeout keeps OBS from aborting during that first connection. Use the exact
`srtUrl` returned by the register endpoint rather than hardcoding port 9999:
the always-running demo uses `9999`, so a real encoder receives the next port.

---

## 🎮 API Endpoints

### Base URL: `http://localhost:4000/api`

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/auth/register` | POST | Register a new user (`username`, `email`, `password`) → `201 {token, user}` |
| `/auth/login` | POST | Login with username or email (`login`, `password`) → `200 {token, user}` |
| `/users/me` | GET | Get the authenticated user's profile (Bearer token) |
| `/users/me` | PUT | Update own profile (`bio`, `avatarUrl`, `bannerUrl`) (Bearer token) |
| `/users/me/password` | PUT | Change own password (`currentPassword`, `newPassword`) (Bearer token) |
| `/users/{username}` | GET | Get a public profile by username |
| `/users/me/following` | GET | List the users followed by the authenticated user (Bearer token) |
| `/users/{username}/follow` | POST | Follow a user → `200 {following: true, followersCount}` (Bearer token) |
| `/users/{username}/follow` | DELETE | Unfollow a user → `200 {following: false, followersCount}` (Bearer token) |
| `/streams` | GET | List all streams |
| `/streams/available` | GET | Get active streams with HLS URLs |
| `/streams/:id` | GET | Get stream details |
| `/streams/:id/hls` | GET | Get HLS playlist URL |
| `/categories` | GET | List categories |
| `/categories/:id` | GET | Get category details |
| `/health` | GET | Liveness probe: `200 {ok, db: "up", uptimeSeconds}` when the database answers, otherwise `503 {ok: false, db: "down"}` (2s timeout, used by the Docker healthcheck) |

### Authentication

**Register:**

```bash
curl -X POST http://localhost:4200/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"username":"jane_smith","email":"jane@example.com","password":"secret123"}'
```

Validation rules: username `3-30 chars, letters/numbers/underscores only`; valid email (stored lowercase); password `>= 8 chars`. Passwords are hashed with bcrypt (10 rounds) and never returned. Success returns `201 {token, user}` where `user` is `{id, username, email, created_at}`. Duplicate username/email returns `409`. Invalid input returns `400 {errors}`.

**Login:**

```bash
curl -X POST http://localhost:4200/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"login":"jane_smith","password":"secret123"}'
```

`login` accepts a username or an email (email match is case-insensitive). Wrong credentials return `401 {error: "Invalid credentials"}`. The JWT (`JWT_SECRET`, expiry `JWT_EXPIRES_IN`, default `7d`) is returned as `token` and persisted by the Angular client (`fov_auth_token` / `fov_auth_user`). Interactive docs: `http://localhost:4000/api-docs`.

**Profile endpoints (protected):** send the token as `Authorization: Bearer <token>`. `PUT /api/users/me` accepts `{bio, avatarUrl, bannerUrl}` (bio ≤ 300 chars, images are URLs or data URLs ≤ 5 MB). `PUT /api/users/me/password` accepts `{currentPassword, newPassword}` (min 8 chars). `GET /api/users/{username}` returns the public profile (`followersCount`, `followingCount`, and `isFollowing` when authenticated) without the email.

See [DOCUMENTS/API-TESTING.md](DOCUMENTS/API-TESTING.md) for detailed examples.

---

## 🛠️ Development

### Backend Development

```bash
cd backend

# Install dependencies (reproducible, utilise backend/package-lock.json)
npm ci

# Development mode (auto-reload)
npm run dev

# Run tests
npm test

# Code linting
npm run lint
npm run lint:fix
```

See [DOCUMENTS/DEVELOPMENT.md](DOCUMENTS/DEVELOPMENT.md) for details.

### Frontend Development

```bash
cd fov-angular

# Install dependencies (reproducible, utilise fov-angular/package-lock.json)
npm ci

# Start development server
npm start

# Run tests
npm test

# Build for production
npm run build
```

---

## 📦 Deployment

### Docker Deployment

```bash
# Build images
docker build -t fov-backend backend/
docker build -t fov-frontend fov-angular/

# Run with docker-compose
docker-compose -f docker-compose.prod.yml up -d
```

---

## 🔒 Security

**Current Status:** Beta - Security hardening in progress

### Implemented
- CORS configuration
- Connection pooling (Postgres `pg` Pool)
- Environment variable separation
- User registration and login (`POST /api/auth/register`, `POST /api/auth/login`)
- JWT issuance (`JWT_SECRET` / `JWT_EXPIRES_IN`, default `7d`)
- JWT bearer auth middleware (`requireAuth` / `optionalAuth`) protecting profile update, password change, and follow endpoints
- Profile management (`GET/PUT /api/users/me`, avatar/banner/bio) and follow/unfollow
- Password hashing with bcrypt
- Input validation for auth (username, email, password rules)

### TODO (High Priority)
- Global auth guard / protected routes (tokens are issued but endpoints are not yet all protected)
- Input validation & sanitization (broader coverage beyond auth)
- Rate limiting
- HTTPS enforcement

See [DOCUMENTS/SECURITY.md](DOCUMENTS/SECURITY.md) for full security policy.

---

## 📖 Documentation

- [Backend Architecture](DOCUMENTS/ARCHITECTURE.md) - System design & technical justification
- [Backend API Testing](DOCUMENTS/API-TESTING.md) - API endpoint examples
- [Deployment Guide](DOCUMENTS/DEPLOYMENT.md) - Production setup
- [Development Guide](DOCUMENTS/DEVELOPMENT.md) - Development workflow
- [Security Policy](DOCUMENTS/SECURITY.md) - Security practices & roadmap
- [Code Review](DOCUMENTS/CODE-REVIEW.md) - How pull requests are reviewed (approvals and argued change requests)
- [Changelog](DOCUMENTS/CHANGELOG.md) - Version history

---

## 🐛 Troubleshooting

| Issue | Solution |
|-------|----------|
| **`container web-fov-fov-db-1 is unhealthy`** | The `.env` file is missing at the root of the repository, or `DB_PASSWORD` is empty. See [Quick Start](#option-1-docker-compose-recommended) |
| **Can't connect to database** | Check DB_HOST/DB_USER/DB_PASSWORD in `.env`. Run `node test-db.js` |
| **SRT port already in use** | Change `SRT_PORT` in `.env` or kill process on port 9999 |
| **Frontend can't reach backend** | Verify backend is running on port 4000. Check CORS_ORIGIN in `.env` |
| **OBS fails to start SRT / FFmpeg says `Protocol not found`** | FFmpeg must be built with SRT. macOS: `brew install ffmpeg-full` and set `FFMPEG_PATH=/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg`. Verify with `ffmpeg -protocols \| grep -w srt`. |
| **No HLS segments being generated** | Check FFmpeg is installed and has SRT support: `ffmpeg -protocols \| grep -w srt` |

---

## 👥 Maintainers

| Name | GitHub |
|------|--------|
| Raphael Scandella | [@RaphxelS](https://github.com/RaphxelS) |
| Samy Nasset | [@Slymoz](https://github.com/Slymoz) |
| Lucas Loustalot | [@LucasLoustalot](https://github.com/LucasLoustalot) |

---

## 📝 License

See [LICENSE](LICENSE) file for details.

---

**Last Updated:** October 2026
**Current Version:** 1.2.0
